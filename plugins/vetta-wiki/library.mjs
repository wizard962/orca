import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { watch } from 'node:fs'
import { join } from 'node:path'
import {
  applyQuarantine,
  attemptedFiles,
  EMPTY_FAILURES,
  quarantinedPaths,
  reconcileFailures
} from './core/processing-failures.mjs'
import { diffRaws, planOrphans } from './core/raw-diff.mjs'
import { rebuildManifest } from './core/derived-indexes.mjs'
import { serializeWikiPage } from './core/frontmatter.mjs'
import { planProcessingBatches } from './core/batch-planner.mjs'
import {
  atomic,
  hash,
  ignored,
  json,
  rebuild,
  save,
  scanRaws,
  scanWiki,
  verifyPage,
  verifyRaw,
  writePage
} from './store.mjs'

const now = () => new Date().toISOString()
async function readFailures(root) {
  try {
    const data = await json(root, 'failures.json', EMPTY_FAILURES)
    if (
      data?.version !== 1 ||
      !data.entries ||
      typeof data.entries !== 'object' ||
      Array.isArray(data.entries)
    ) {
      return EMPTY_FAILURES
    }
    for (const [path, entry] of Object.entries(data.entries)) {
      if (
        entry?.source_path !== path ||
        typeof entry.source_hash !== 'string' ||
        !Number.isSafeInteger(entry.attempts) ||
        entry.attempts < 1 ||
        typeof entry.quarantined !== 'boolean'
      ) {
        delete data.entries[path]
      }
    }
    return data
  } catch (e) {
    if (!(e instanceof SyntaxError)) {
      throw e
    }
    return EMPTY_FAILURES
  }
}
async function snapshot(root, attempted = [], retry = false) {
  const { pages, damaged } = await scanWiki(root)
  const raws = await scanRaws(root)
  const currentRaws = new Map(raws.map((r) => [r.source_path, r.source_hash]))
  const live = pages.filter((p) => p.frontmatter.orphaned_at === null)
  const presentByPath = new Map(live.map(({ frontmatter: f }) => [f.source_path, f.source_hash]))
  const failures = reconcileFailures({
    failures: retry ? EMPTY_FAILURES : await readFailures(root),
    attempted,
    presentByPath,
    currentRaws,
    now: now()
  })
  for (const [path, f] of Object.entries(failures.entries)) {
    if (presentByPath.get(path) === f.source_hash) {
      delete failures.entries[path]
    }
  }
  const manifest = rebuildManifest(pages)
  const diff = applyQuarantine(
    diffRaws(manifest.pages, raws),
    quarantinedPaths(failures, currentRaws)
  )
  const status = {
    indexed: live.length,
    pending: attemptedFiles(diff).length,
    failed: Object.keys(failures.entries).length,
    orphans: pages.length - live.length,
    damaged: damaged.length
  }
  return { pages, raws, manifest, diff, failures, status }
}

async function prepare(root, retry) {
  const time = now()
  const initial = await snapshot(root, [], retry)
  const present = new Set(initial.raws.map((r) => r.source_path))
  let restored = false
  for (const page of initial.pages) {
    const f = page.frontmatter
    if (
      !f.orphaned_at ||
      !present.has(f.source_path) ||
      initial.pages.some(
        (p) => !p.frontmatter.orphaned_at && p.frontmatter.source_path === f.source_path
      )
    ) {
      continue
    }
    f.orphaned_at = null
    await atomic(root, `wiki/${page.path}`, serializeWikiPage(f, page.body), () =>
      verifyPage(root, page)
    )
    restored = true
  }
  const state = restored ? await snapshot(root, [], retry) : initial
  const { pages, raws, manifest, diff } = state
  const { toReap, toMark } = planOrphans(manifest, diff, time)
  const byId = new Map(pages.map((p) => [p.frontmatter.id, p]))
  const byPath = new Map(raws.map((r) => [r.source_path, r]))
  for (const change of [...diff.moved, ...toMark]) {
    const page = byId.get(change.id)
    const raw = byPath.get(change.to)
    const patch = raw ? { source: raw.source, source_path: raw.source_path } : { orphaned_at: time }
    const data = serializeWikiPage({ ...page.frontmatter, ...patch, updated_at: time }, page.body)
    await atomic(root, `wiki/${page.path}`, data, async () => {
      await verifyPage(root, page)
      if (raw) {
        await verifyRaw(root, raw)
      }
    })
  }
  for (const entry of toReap) {
    if (byPath.has(entry.source_path)) {
      continue
    }
    await unlink(await verifyPage(root, byId.get(entry.id)))
  }
  const sizes = new Map(raws.map((r) => [r.source_path, r.size]))
  const batches = planProcessingBatches(diff, sizes, {
    maxFilesPerBatch: 8,
    maxBytesPerBatch: 512 * 1024
  }).map((batch) => [
    ...batch.added.map(({ raw }) => raw),
    ...batch.changed.map((c) => ({
      ...byPath.get(c.source_path),
      id: c.id,
      revision: byId.get(c.id).revision
    }))
  ])
  return {
    batches,
    state:
      diff.moved.length || toMark.length || toReap.length ? await snapshot(root, [], retry) : state
  }
}

export class Library {
  tail = Promise.resolve()
  controller = new AbortController()
  status = { indexed: 0, pending: 0, failed: 0, orphans: 0, damaged: 0 }
  constructor(config, runner, storage, notify = () => {}) {
    this.config = config
    this.root = config.root
    this.runner = runner
    this.storage = storage
    this.notify = notify
    this.key = `batch-${hash(`${config.id}\n${config.root}`).slice(0, 24)}`
  }
  serial(task) {
    const run = this.tail.then(() => {
      this.controller.signal.throwIfAborted()
      return task()
    })
    this.tail = run.catch(() => {})
    return run
  }
  async refresh({ pages, status, failures }) {
    await save(this.root, 'failures.json', failures)
    await rebuild(this.root, pages)
    this.status = status
    this.notify()
  }
  authorize(req) {
    const grant = this.grant
    if (
      !grant ||
      grant.expires <= Date.now() ||
      typeof req.token !== 'string' ||
      hash(req.token) !== grant.digest
    ) {
      throw new Error('Processing authorization required')
    }
    const item = grant.items.find((i) => i.source_path === req.source_path)
    if (!item) {
      throw new Error('Outside processing batch')
    }
    return item
  }
  async readRaw(req) {
    const item = this.authorize(req)
    const bytes = await verifyRaw(this.root, item)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
  async write(req) {
    const item = this.authorize(req)
    if (req.source_hash !== item.source_hash || req.id !== item.id) {
      throw new Error('Stale batch identity')
    }
    const grant = this.grant
    const result = await writePage(this.root, req, item.revision)
    grant.items = grant.items.filter((i) => i !== item)
    return result
  }
  async process(batch, resume = false) {
    const signal = this.controller.signal
    const token = randomUUID()
    const grant = resume
      ? { ...batch }
      : { items: batch, digest: hash(token), expires: Date.now() + 3600000 }
    const attempted = [...grant.items]
    if (resume) {
      const { pages } = await this.serial(() => scanWiki(this.root))
      grant.items = attempted.filter(
        (item) =>
          !pages.some(
            ({ frontmatter: f }) =>
              !f.orphaned_at &&
              f.source_path === item.source_path &&
              f.source_hash === item.source_hash
          )
      )
    }
    this.grant = grant
    try {
      if (!resume) {
        grant.requestId = await this.runner.start(this.config, attempted, token, signal)
        await this.storage.set(this.key, { ...grant, items: attempted })
      }
      await this.runner.wait(grant.requestId, grant.expires, signal)
    } catch (e) {
      signal.throwIfAborted()
      this.error = e.message
    } finally {
      this.grant = null
    }
    await this.serial(async () => this.refresh(await snapshot(this.root, attempted)))
    await this.storage.delete(this.key)
  }
  async round(retry = false) {
    this.error = ''
    const pending = await this.storage.get(this.key)
    if (pending) {
      await this.process(pending, true)
      return
    }
    const batches = await this.serial(async () => {
      const { batches, state } = await prepare(this.root, retry)
      await this.refresh(state)
      return batches
    })
    if (this.config.agent) {
      for (const batch of batches) {
        this.controller.signal.throwIfAborted()
        await this.process(batch)
      }
    }
  }
  trigger(retry = false) {
    this.retry ||= retry
    this.dirty = true
    if (this.running) {
      return this.running
    }
    this.running = (async () => {
      while (this.dirty && !this.controller.signal.aborted) {
        this.dirty = false
        const reset = this.retry
        this.retry = false
        try {
          await this.round(reset)
        } catch (e) {
          this.error = e.message
        }
      }
    })().finally(() => {
      this.running = null
      this.notify()
    })
    return this.running
  }
  start() {
    const schedule = (_event, name) => {
      if (name && name.split(/[\\/]/).some(ignored)) {
        return
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.trigger(), 750)
    }
    try {
      this.watcher = watch(join(this.root, 'raws'), { recursive: true }, schedule)
      this.watcher.on('error', () => this.watcher.close())
    } catch {
      /* Periodic reconciliation also covers unsupported filesystems. */
    }
    this.interval = setInterval(() => {
      if (!this.running) {
        this.trigger()
      }
    }, 60000)
    this.trigger()
  }
  async stop() {
    this.controller.abort()
    this.watcher?.close()
    clearInterval(this.interval)
    clearTimeout(this.timer)
    await Promise.allSettled([this.running, this.tail])
  }
}
