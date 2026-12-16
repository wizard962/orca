import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Library } from './library.mjs'
import { hash, scanWiki, atomic, writePage } from './store.mjs'
import { call, respond } from './mcp.mjs'
import { register } from './worker.mjs'

async function fixture(t, id = 'docs') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vetta-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'raws', 'manual'), { recursive: true })
  await mkdir(join(root, 'wiki'))
  const storage = new Map()
  const lib = new Library({ id, root, agent: 'fake' }, null, storage)
  const libraries = new Map([[id, lib]])
  const tool = (name, args = {}) => call(libraries, name, { libraryId: id, ...args })
  const raw = (name, text) => writeFile(join(root, 'raws', 'manual', name), text)
  const batches = []
  lib.runner = {
    async start(_, items, token) {
      batches.push(items)
      for (const item of items) {
        const body = await tool('kb_read_page', { source_path: item.source_path, token })
        await tool('kb_write_page', { ...page(item.source_path, body), id: item.id, token })
      }
      return 'receipt'
    },
    async wait() {}
  }
  return { root, lib, libraries, tool, raw, batches, storage }
}
function page(source_path, body) {
  return {
    source_path,
    source: 'manual',
    source_hash: hash(body),
    path: source_path + '.md',
    tags: [' API ', '文档'],
    title: source_path,
    summary: '摘要',
    body
  }
}

test('copy, update, move, orphan and reap preserve independent page identities', async (t) => {
  const { root, lib, raw, tool, batches } = await fixture(t)
  await raw('a', 'same')
  await raw('b', 'same')
  await raw('temp.tmp', 'skip')
  await lib.round()
  const cards = await tool('kb_filter_by_tags', {
    all: ['api'],
    any: ['文档', 'other'],
    none: ['private']
  })
  assert.equal(cards.length, 2)
  assert.notEqual(cards[0].id, cards[1].id)
  assert.deepEqual(await tool('kb_filter_by_tags', { none: ['api'] }), [])
  const first = cards.find((p) => p.source_path === 'manual/a')
  await writeFile(join(root, 'manifest.json'), 'broken')
  await lib.round()
  assert.equal(batches.length, 1)
  assert.equal(JSON.parse(await readFile(join(root, 'manifest.json'))).pages.length, 2)
  await raw('a', 'edited')
  await lib.round()
  assert.equal((await tool('kb_read_page', { id: first.id })).body, 'edited')
  await rename(join(root, 'raws/manual/a'), join(root, 'raws/manual/c'))
  await lib.round()
  assert.equal((await tool('kb_read_page', { id: first.id })).frontmatter.source_path, 'manual/c')
  assert.equal(batches.length, 2)
  await unlink(join(root, 'raws/manual/c'))
  await lib.round()
  assert.equal(lib.status.orphans, 1)
  assert.equal((await tool('kb_list_available_tags'))[0].count, 1)
  assert.doesNotMatch(await readFile(join(root, 'indexes/INDEX.md'), 'utf8'), /manual\/a/)
  await lib.round()
  assert.equal((await scanWiki(root)).pages.length, 1)
})

test('unsafe parents, leaf symlinks, stale inputs and failed commits cannot replace data', async (t) => {
  const { root, raw } = await fixture(t)
  const outside = await fixture(t, 'outside')
  await raw('a', 'raw')
  const req = page('manual/a', 'raw')
  await symlink(outside.root, join(root, 'wiki/link'), 'junction')
  for (const path of [
    '../out.md',
    '/abs.md',
    'a/../../out.md',
    'C:\\file.md',
    'link/out.md',
    'bad/../x.md'
  ])
    await assert.rejects(writePage(root, { ...req, path }))
  assert.deepEqual((await readdir(outside.root)).sort(), ['raws', 'wiki'])
  await symlink(outside.root, join(root, 'wiki/leaf.md'), 'junction')
  await assert.rejects(writePage(root, { ...req, path: 'leaf.md' }))
  await writePage(root, req)
  const target = join(root, 'wiki', req.path)
  const original = await readFile(target, 'utf8')
  await raw('a', 'changed')
  await assert.rejects(writePage(root, { ...req, body: 'stale' }), /Source changed/)
  await assert.rejects(
    atomic(root, 'wiki/' + req.path, 'partial', async () => {
      assert.equal(await readFile(target, 'utf8'), original)
      throw Error('interrupted')
    }),
    /interrupted/
  )
  assert.equal(await readFile(target, 'utf8'), original)
  assert.deepEqual(await readdir(join(root, 'wiki/manual')), ['a.md'])
})

test('three failed attempts quarantine only the unchanged source and retry resets it', async (t) => {
  const { lib, root, raw } = await fixture(t)
  let count = 0
  lib.runner = {
    async start() {
      count++
      throw Error('failed')
    }
  }
  await raw('a', 'a')
  for (let i = 0; i < 4; i++) await lib.round()
  assert.equal(count, 3)
  const entry = async () =>
    JSON.parse(await readFile(join(root, 'failures.json'))).entries['manual/a']
  assert.equal((await entry()).quarantined, true)
  await raw('a', 'b')
  await lib.round()
  assert.equal((await entry()).attempts, 1)
  await lib.round(true)
  assert.equal((await entry()).attempts, 1)
})

test('shared MCP routes by explicit library and rejects missing, foreign or replayed grants', async (t) => {
  const a = await fixture(t, 'a'),
    b = await fixture(t, 'b')
  const libs = new Map([...a.libraries, ...b.libraries])
  await a.raw('one', 'private')
  await a.lib.round()
  const [card] = await a.tool('kb_filter_by_tags')
  const rpc = async (name, args) =>
    (
      await respond(
        libs,
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args }
        })
      )
    ).result
  for (const libraryId of [undefined, '../a', 'b'])
    assert.equal((await rpc('kb_read_page', { id: card.id, libraryId })).isError, true)
  assert.match(
    (await rpc('kb_read_page', { id: card.id, libraryId: 'a' })).content[0].text,
    /private/
  )
  const req = page('manual/two', 'two')
  await b.raw('two', 'two')
  b.lib.grant = {
    items: [{ source_path: req.source_path, source_hash: req.source_hash }],
    digest: hash('secret'),
    expires: Date.now() + 60000
  }
  for (const libraryId of ['a', 'b'])
    assert.equal((await rpc('kb_write_page', { ...req, libraryId, token: 'wrong' })).isError, true)
  const write = () => rpc('kb_write_page', { ...req, libraryId: 'b', token: 'secret' })
  const results = await Promise.all([write(), write()])
  assert.equal(results.filter((r) => r.isError).length, 1)
  assert.equal((await scanWiki(b.root)).pages.length, 1)
  await assert.rejects(
    register([
      { id: 'a', root: a.root },
      { id: 'b', root: join(a.root, 'wiki') }
    ]),
    /重叠/
  )
})

test('restart waits on saved receipt without launching a duplicate chat', async (t) => {
  const { lib, raw, storage } = await fixture(t)
  await raw('a', 'x')
  lib.runner = {
    async start() {
      return 'req-7'
    },
    async wait() {
      lib.controller.abort()
      throw Error('stopped')
    }
  }
  await assert.rejects(lib.round(), { name: 'AbortError' })
  assert.equal(storage.get(lib.key).requestId, 'req-7')
  let waited
  const next = new Library(
    lib.config,
    {
      async wait(id) {
        waited = id
      }
    },
    storage
  )
  await next.round()
  assert.equal(waited, 'req-7')
  assert.equal(storage.size, 0)
  assert.equal(next.status.failed, 1)
})

test('an editor change while the agent is reading survives the stale batch', async (t) => {
  const { root, lib, raw, tool } = await fixture(t)
  await raw('a', 'v1')
  await lib.round()
  await raw('a', 'v2')
  const target = join(root, 'wiki/manual/a.md')
  const edited = (await readFile(target, 'utf8')) + '\nLocal note\n'
  lib.runner.start = async (_, items, token) => {
    await writeFile(target, edited)
    await assert.rejects(
      tool('kb_write_page', { ...page('manual/a', 'v2'), id: items[0].id, token }),
      /edited since batch/
    )
    return 'req'
  }
  await lib.round()
  assert.equal(await readFile(target, 'utf8'), edited)
  assert.equal(lib.status.failed, 1)
})
