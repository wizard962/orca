import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { channel } from 'node:diagnostics_channel'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, loadavg, release, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import watcher from '@parcel/watcher'
import { createJiti } from 'jiti'

assert.equal(process.env.ORCA_BACKGROUND_LAUNCH, '1')
const load = createJiti(import.meta.url)
const source = (file) => load.import(`../../../../src/${file}.ts`)
const scm = (file) => source(`main/git/source-control/${file}`)
const { GitAdmissionScheduler } = await source('shared/git/admission/git-admission-scheduler')
const { findGitSubcommandIndex } = await source('shared/git/commands/git-command-classification')
const { createGitStatusRefreshScheduler } = await source(
  'renderer/src/components/right-sidebar/source-control/sync/git-status-refresh-scheduler'
)
const { getStatus } = await scm('status/status-read')
const { getDiff } = await scm('diffs/file-diff')
const { getCommitDiff } = await scm('comparisons/commit-diff')
const { gitDiffReadDedupe, statusReadLeaseOwner } = await scm('git-read-cache-invalidation')
const { terminateAllGitCatFileBatchWorkers } = await scm('diffs/git-cat-file-batch-pool')
const files = Array.from({ length: 64 }, (_, i) => `file-${i}.txt`)
const events = []
let phase = 'setup'
const now = () => performance.now()
function record(kind, command, detail = {}) {
  events.push({ ms: now(), phase, kind, command, ...detail })
}
const commandOf = (args) => args[findGitSubcommandIndex(args)] ?? 'unknown'

// Observe grants and successful process starts independently (batch workers can bypass admission).
const acquire = GitAdmissionScheduler.prototype.acquire
GitAdmissionScheduler.prototype.acquire = async function (request) {
  const grant = await acquire.call(this, request)
  record('grant', commandOf(request.args), { waitMs: grant.queueWaitMs })
  return grant
}
channel('child_process').subscribe(({ process: child }) => {
  child.once('spawn', () => {
    if (/^git(\.exe)?$/i.test(basename(child.spawnfile))) {
      record('spawn', commandOf(child.spawnargs.slice(1)), {
        pid: child.pid,
        batch: child.spawnargs.includes('--batch')
      })
    }
  })
})
function observeReads(owner, method, name) {
  const original = owner[method]
  owner[method] = function (...args) {
    record('request', name)
    const run = args.pop()
    return original.call(this, ...args, (...inputs) => {
      record('load', name)
      return run(...inputs)
    })
  }
}
observeReads(statusReadLeaseOwner, 'lease', 'status')
observeReads(gitDiffReadDedupe, 'run', 'diff')

function summarize() {
  const commands = {}
  for (const cmd of new Set([
    'ls-tree',
    'status',
    ...events.filter((e) => ['grant', 'spawn'].includes(e.kind)).map((e) => e.command)
  ])) {
    const rows = events.filter((e) => e.command === cmd)
    const waits = rows
      .filter((e) => e.kind === 'grant')
      .map((e) => e.waitMs)
      .sort((a, b) => a - b)
    commands[cmd] = {
      spawns: rows.filter((e) => e.kind === 'spawn').length,
      grants: waits.length,
      queueP95Ms: waits[Math.ceil(0.95 * waits.length) - 1] ?? null
    }
  }
  const reads = {}
  for (const cmd of ['status', 'diff']) {
    const count = (kind) => events.filter((e) => e.kind === kind && e.command === cmd).length
    const requests = count('request')
    const loads = count('load')
    assert(
      requests && loads && commands.status.spawns && commands.status.grants,
      'missing instrumentation'
    )
    reads[cmd] = { requests, loads, mergedFraction: 1 - loads / requests }
  }
  return { commands, reads }
}

async function burst(dir, names, content) {
  await Promise.all(names.map((name) => writeFile(join(dir, name), content)))
}
async function watchBurst(dir, names) {
  let error
  const subscription = await watcher.subscribe(dir, (err, changes) => {
    if (err) {
      error = err
      return
    }
    record('watch', 'parcel', { paths: changes.map((e) => basename(e.path)) })
  })
  try {
    await burst(dir, names, 'dirty\n')
    for (let i = 0; i < 100 && !error; i++) {
      const seen = new Set(
        events.filter((e) => e.phase === phase && e.kind === 'watch').flatMap((e) => e.paths)
      )
      if (names.every((name) => seen.has(name))) {
        return
      }
      await delay(50)
    }
    throw error ?? new Error('watch delivery incomplete')
  } finally {
    await subscription.unsubscribe()
  }
}

const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-storm-')))
const repo = join(root, 'repo')
const folder = join(root, 'folder')
const git = (...args) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim()
async function checkStatus(branch) {
  const statuses = await Promise.all(Array.from({ length: 8 }, () => getStatus(repo)))
  for (const status of statuses) {
    assert.equal(status.readError, undefined)
    assert.equal(status.branch, `refs/heads/${branch}`)
    assert.deepEqual(
      status.entries.map((e) => [e.path, e.area, e.status]).sort(),
      files.map((f) => [f, 'unstaged', 'modified']).sort()
    )
  }
}
async function refreshAfterBurst() {
  const complete = Promise.withResolvers()
  const scheduler = createGitStatusRefreshScheduler(
    () => checkStatus('base').then(complete.resolve, complete.reject),
    {
      safetyIntervalMs: 60000,
      activityDebounceMs: 125,
      activityMinGapMs: 3000,
      slowTaskBackoff: { idleMultiplier: 1, changeSignalMultiplier: 1, maxIntervalMs: 300000 }
    }
  )
  try {
    for (const name of files) {
      record('signal', 'status', { name })
      scheduler.signal()
    }
    await complete.promise
  } finally {
    scheduler.dispose()
  }
}

const env = {
  node: process.version,
  platform: process.platform,
  release: release(),
  cpus: availableParallelism(),
  loadStart: loadavg(),
  start: new Date().toISOString()
}
try {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_') || key === 'ORCA_GIT_ADMISSION_DISABLED') {
      delete process.env[key]
    }
  }
  Object.assign(process.env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, 'empty-config'),
    GIT_TERMINAL_PROMPT: '0',
    ORCA_DEV_USER_DATA_PATH: root,
    ORCA_CHILD_PROCESS_WORKER_DISABLED: '1'
  })
  await mkdir(repo)
  await mkdir(folder)
  env.git = git('--version')
  git('init', '-q')
  git('symbolic-ref', 'HEAD', 'refs/heads/base')
  git('config', 'user.name', 'Fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  await burst(repo, files, 'base\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  const parentOid = git('rev-parse', 'HEAD')
  git('checkout', '-qb', 'next')
  const added = files.slice(0, 8).map((name) => `added-${name}`)
  await burst(repo, added, 'added\n')
  git('add', '.')
  git('commit', '-qm', 'next')
  const commitOid = git('rev-parse', 'HEAD')
  git('update-index', '--add', '--cacheinfo', `160000,${parentOid},fixture-link`)
  const linkedOid = git('commit-tree', git('write-tree'), '-m', 'gitlink')
  git('reset', '-q', 'HEAD', '--', 'fixture-link')
  git('checkout', '-q', 'base')
  phase = 'folder'
  await watchBurst(folder, files)
  phase = 'edit'
  await watchBurst(repo, files)
  const lastEvent = events.findLast((event) => event.kind === 'watch').ms
  await refreshAfterBurst()
  const eventToStatusMs = now() - lastEvent
  phase = 'switch'
  git('checkout', '-q', 'next')
  const switched = now()
  await checkStatus('next')
  const switchToStatusMs = now() - switched
  for (const round of [1, 2, 3, 4]) {
    if (round === 3) {
      phase = 'settle'
      await delay(2500)
    }
    phase = `working-${round}`
    const working = await Promise.all(
      [...files.slice(0, 16), ...files.slice(0, 16)].map((name) => getDiff(repo, name, false))
    )
    for (const diff of working) {
      assert.equal(diff.originalContent, 'base\n')
      assert.equal(diff.modifiedContent, 'dirty\n')
    }
    phase = `added-${round}`
    const commits = await Promise.all(
      [...added, ...added].map((filePath) =>
        getCommitDiff(repo, { commitOid, parentOid, filePath })
      )
    )
    for (const diff of commits) {
      assert.equal(diff.originalContent, '')
      assert.equal(diff.modifiedContent, 'added\n')
    }
  }
  phase = 'gitlink'
  for (let i = 0; i < 4; i++) {
    const result = await getCommitDiff(repo, { commitOid: linkedOid, filePath: 'fixture-link' })
    assert.equal(result.modifiedContent, `Subproject commit ${parentOid}\n`)
  }
  phase = 'idle'
  await delay(2000)
  phase = 'verify'
  await checkStatus('next')
  assert.equal(await terminateAllGitCatFileBatchWorkers(), true)
  console.log(
    JSON.stringify(
      {
        env: { ...env, loadEnd: loadavg() },
        eventToStatusMs,
        switchToStatusMs,
        ...summarize(),
        events
      },
      null,
      2
    )
  )
} finally {
  await terminateAllGitCatFileBatchWorkers()
  await rm(root, { recursive: true, force: true })
}
