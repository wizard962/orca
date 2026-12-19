import { createHash, randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  unlink,
  writeFile
} from 'node:fs/promises'
import { isAbsolute, join, dirname } from 'node:path'
import { parseWikiPage, serializeWikiPage } from './core/frontmatter.mjs'
import { rebuildManifest, rebuildTagsIndex } from './core/derived-indexes.mjs'
import { buildIndexMap } from './core/index-map.mjs'
import { resolveUpsert } from './core/page-upsert.mjs'

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const ignored = (name) =>
  name.startsWith('.') || /(~|\.tmp|\.sw[op]|\.part|\.crdownload)$/i.test(name)
export function segments(path) {
  if (
    typeof path !== 'string' ||
    !path ||
    path
      .split('/')
      .some(
        (s) =>
          !s ||
          s.startsWith('.') ||
          Array.from(s).some((char) => char.charCodeAt(0) < 32) ||
          /[. ]$|[<>:"\\|?*]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)
      )
  ) {
    throw new Error('Unsafe relative path')
  }
  return path.split('/')
}
async function info(file) {
  try {
    return await lstat(file)
  } catch (e) {
    if (e.code !== 'ENOENT') {
      throw e
    }
  }
}
export async function directory(root, parts = [], create = false) {
  if (!isAbsolute(root) || (await realpath(root)) !== root) {
    throw new Error('Library root changed')
  }
  let dir = root
  for (const part of parts) {
    dir = join(dir, part)
    if (create && !(await info(dir))) {
      await mkdir(dir)
    }
    if (!(await lstat(dir)).isDirectory() || (await realpath(dir)) !== dir) {
      throw new Error('Unsafe directory or symlink')
    }
  }
  return dir
}
export async function filePath(root, path, create = false) {
  const parts = segments(path),
    name = parts.pop()
  const file = join(await directory(root, parts, create), name)
  const st = await info(file)
  if (st && (!st.isFile() || st.nlink !== 1 || (await realpath(file)) !== file)) {
    throw new Error('Unsafe file or symlink')
  }
  return file
}
export async function atomic(root, path, data, beforeCommit) {
  const target = await filePath(root, path, true)
  if (!beforeCommit && (await info(target)) && (await readFile(target, 'utf8')) === data) {
    return
  }
  const temp = join(dirname(target), `.${randomUUID()}.tmp`)
  await writeFile(temp, data, { flag: 'wx', mode: 0o600 }).catch(async (e) => {
    if (e.code !== 'EEXIST') {
      await unlink(temp).catch(() => {})
    }
    throw e
  })
  try {
    await beforeCommit?.()
    await filePath(root, path)
    await rename(temp, target)
  } finally {
    await unlink(temp).catch(() => {})
  }
}
export async function json(root, path, fallback) {
  const target = await filePath(root, path)
  return (await info(target)) ? JSON.parse(await readFile(target, 'utf8')) : fallback
}
export const save = (root, path, value) => atomic(root, path, `${JSON.stringify(value, null, 2)}\n`)
async function* walk(root, base, parts = []) {
  const dir = await directory(root, [base, ...parts])
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (ignored(entry.name)) {
      continue
    }
    const next = [...parts, entry.name]
    if (entry.isDirectory()) {
      yield* walk(root, base, next)
    } else if (
      entry.isFile() &&
      (base === 'raws' ? parts.length > 0 : entry.name.endsWith('.md'))
    ) {
      const path = next.join('/')
      yield { path, bytes: await readFile(await filePath(root, `${base}/${path}`)) }
    }
  }
}
export async function scanRaws(root) {
  const raws = []
  for await (const { path, bytes } of walk(root, 'raws')) {
    raws.push({
      source: path.split('/')[0],
      source_path: path,
      source_hash: hash(bytes),
      size: bytes.length
    })
  }
  return raws.sort((a, b) => a.source_path.localeCompare(b.source_path))
}
export async function scanWiki(root) {
  const pages = [],
    damaged = [],
    ids = new Set()
  for await (const { path, bytes } of walk(root, 'wiki')) {
    let parsed
    try {
      parsed = parseWikiPage(bytes.toString())
    } catch {
      damaged.push(path)
      continue
    }
    if (ids.has(parsed.frontmatter.id)) {
      throw new Error(`Duplicate page id: ${path}`)
    }
    ids.add(parsed.frontmatter.id)
    pages.push({ ...parsed, path, revision: hash(bytes) })
  }
  return { pages, damaged }
}
export async function rebuild(root, pages) {
  await save(root, 'manifest.json', rebuildManifest(pages))
  await save(root, 'tags.json', rebuildTagsIndex(pages))
  await atomic(root, 'indexes/INDEX.md', buildIndexMap(pages))
}
export async function verifyPage(root, page) {
  const file = await filePath(root, `wiki/${page.path}`)
  if (hash(await readFile(file)) !== page.revision) {
    throw new Error('Page changed during processing')
  }
  return file
}
export async function verifyRaw(root, item) {
  const bytes = await readFile(await filePath(root, `raws/${item.source_path}`))
  if (hash(bytes) !== item.source_hash) {
    throw new Error('Source changed during processing')
  }
  return bytes
}
export async function writePage(root, req, expectedRevision) {
  const parts = segments(req.source_path)
  const targetParts = segments(req.path)
  if (
    !req.path.endsWith('.md') ||
    targetParts.some(ignored) ||
    parts.length < 2 ||
    parts[0] !== req.source ||
    parts.some(ignored) ||
    !Array.isArray(req.tags) ||
    !req.tags.every((t) => typeof t === 'string') ||
    req.tags.length > 5 ||
    typeof req.body !== 'string'
  ) {
    throw new Error('Invalid page')
  }
  const { pages } = await scanWiki(root)
  const previous = pages.find(
    (p) => p.frontmatter.source_path === req.source_path && !p.frontmatter.orphaned_at
  )
  const existing = pages.find((p) => p.frontmatter.id === req.id)
  if (
    (req.id != null && existing?.frontmatter.source_path !== req.source_path) ||
    (previous &&
      previous !== existing &&
      (existing || previous.frontmatter.source_hash !== req.source_hash))
  ) {
    throw new Error('Source/id conflict')
  }
  const bySource = pages.find(
    (p) =>
      p.frontmatter.source_path === req.source_path &&
      p.frontmatter.source_hash === req.source_hash &&
      (!previous || p === previous)
  )
  const { action, frontmatter } = resolveUpsert(
    req,
    { byId: () => existing?.frontmatter, bySource: () => bySource?.frontmatter },
    new Date().toISOString(),
    randomUUID
  )
  const old = existing ?? bySource
  if (expectedRevision && old?.revision !== expectedRevision) {
    throw new Error('Page edited since batch started')
  }
  const path = old?.path ?? req.path
  await atomic(root, `wiki/${path}`, serializeWikiPage(frontmatter, req.body), async () => {
    await verifyRaw(root, req)
    if (old) {
      await verifyPage(root, old)
    } else if (await info(await filePath(root, `wiki/${path}`))) {
      throw new Error('Page path occupied')
    }
  })
  return { action, id: frontmatter.id, path }
}
