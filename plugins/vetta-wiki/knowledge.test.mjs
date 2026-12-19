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
  stat,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { once } from 'node:events'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { Library } from './library.mjs'
import { hash, scanWiki, atomic, writePage } from './store.mjs'
import { call, listen, respond } from './mcp.mjs'
import activate, { deactivate, register } from './worker.mjs'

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
    path: `${source_path}.md`,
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
  ]) {
    await assert.rejects(writePage(root, { ...req, path }))
  }
  assert.deepEqual((await readdir(outside.root)).sort(), ['raws', 'wiki'])
  await symlink(outside.root, join(root, 'wiki/leaf.md'), 'junction')
  await assert.rejects(writePage(root, { ...req, path: 'leaf.md' }))
  await writePage(root, req)
  const target = join(root, 'wiki', req.path)
  const original = await readFile(target, 'utf8')
  await raw('a', 'changed')
  await assert.rejects(writePage(root, { ...req, body: 'stale' }), /Source changed/)
  await assert.rejects(
    atomic(root, `wiki/${req.path}`, 'partial', async () => {
      assert.equal(await readFile(target, 'utf8'), original)
      throw new Error('interrupted')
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
      throw new Error('failed')
    }
  }
  await raw('a', 'a')
  for (let i = 0; i < 4; i++) {
    await lib.round()
  }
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
  for (const libraryId of [undefined, '../a', 'b']) {
    assert.equal((await rpc('kb_read_page', { id: card.id, libraryId })).isError, true)
  }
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
  for (const libraryId of ['a', 'b']) {
    assert.equal((await rpc('kb_write_page', { ...req, libraryId, token: 'wrong' })).isError, true)
  }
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
      throw new Error('stopped')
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
  const edited = `${await readFile(target, 'utf8')}\nLocal note\n`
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

test('writer refuses invisible output directories and non-string tags before creating files', async (t) => {
  const { root, raw } = await fixture(t)
  await raw('a', 'raw')
  const req = page('manual/a', 'raw')
  for (const path of ['lost.tmp/a.md', 'notes/draft~/a.md', 'a.part/page.md']) {
    await assert.rejects(writePage(root, { ...req, path }), /Invalid page/)
  }
  await assert.rejects(writePage(root, { ...req, tags: ['ok', 42] }), /Invalid page/)
  assert.deepEqual(await readdir(join(root, 'wiki')), [])
})

const endpointFile = (home) => join(home, '.vetta-wiki', 'endpoint.json')
const readEndpoint = async (home) => JSON.parse(await readFile(endpointFile(home), 'utf8'))

test(
  'private endpoint elects one writer and real stdio bridge discovers it outside plugin cwd',
  { timeout: 10000 },
  async (t) => {
    const { root, libraries } = await fixture(t)
    const dir = join(root, '.vetta-wiki')
    const manifest = JSON.parse(
      await readFile(new URL('./orca-plugin.json', import.meta.url), 'utf8')
    )
    const { args } = manifest.contributes.mcpServers[0]
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, HOME: root, USERPROFILE: root },
      windowsHide: true
    })
    child.stderr.resume()
    const exit = once(child, 'exit')
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
    const close = await listen(libraries, root)
    try {
      const endpoint = await readEndpoint(root)
      assert.equal(endpoint.pid, process.pid)
      assert.ok(endpoint.port > 0 && endpoint.port <= 65535)
      assert.match(endpoint.key, /^[0-9a-f]{64}$/)
      if (process.platform !== 'win32') {
        assert.equal((await stat(dir)).mode & 0o777, 0o700)
        assert.equal((await stat(endpointFile(root))).mode & 0o777, 0o600)
      }
      await assert.rejects(listen(libraries, root), /already running/)
      assert.deepEqual(await readEndpoint(root), endpoint)
      assert.deepEqual(JSON.parse((await lines.next()).value), {
        jsonrpc: '2.0',
        id: 1,
        result: {}
      })
      child.stdin.end()
      assert.equal((await exit)[0], 0)
    } finally {
      child.kill()
      await close()
    }
    assert.deepEqual(await readdir(dir), [])
  }
)

test(
  'MCP bounds authentication by bytes, accepts CRLF and serializes pipelined requests',
  { timeout: 10000 },
  async (t) => {
    const { root, libraries } = await fixture(t)
    const close = await listen(libraries, root)
    try {
      const { port, key } = await readEndpoint(root)
      const open = () => connect(port, '127.0.0.1')
      for (const invalid of ['密'.repeat(43), `${'x'.repeat(64)}\n`, 'short\n']) {
        const socket = open()
        const closed = once(socket, 'close')
        socket.resume()
        socket.write(invalid)
        await closed
      }
      const socket = open()
      const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
      const request = {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'kb_filter_by_tags', arguments: { libraryId: 'docs' } }
      }
      socket.write(key.slice(0, 8))
      socket.write(
        `${key.slice(8)}\r\n${JSON.stringify(request)}\n{"jsonrpc":"2.0","id":2,"method":"ping"}\n`
      )
      assert.equal(JSON.parse((await lines.next()).value).id, 1)
      assert.equal(JSON.parse((await lines.next()).value).id, 2)
      socket.destroy()
    } finally {
      await close()
    }
  }
)

test('startup requests wait for registration and open the deepest canonical local workspace', async (t) => {
  const { root, raw, lib, tool } = await fixture(t)
  const { root: home } = await fixture(t, 'home')
  await raw('a', 'data')
  await lib.round()
  const [{ id }] = await tool('kb_filter_by_tags')
  const alias = join(home, 'alias')
  await symlink(root, alias, 'junction')
  const variable = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
  const previous = process.env[variable]
  process.env[variable] = home
  try {
    assert.equal(homedir(), home)
    const handlers = new Map()
    activate({
      settings: { get: async () => JSON.stringify([{ id: 'docs', root }]) },
      storage: new Map(),
      panels: { handle: (name, fn) => handlers.set(name, fn), post() {} },
      host: {
        async call(name, params) {
          if (name === 'workspace.list') {
            return {
              workspaces: [
                { id: 'remote', hostId: 'ssh:elsewhere', path: join(root, 'wiki') },
                { id: 'parent', hostId: null, path: join(root, '..') },
                { id: 'folder', hostId: 'local', path: alias }
              ]
            }
          }
          return params
        }
      }
    })
    const [opened, scan] = await Promise.all([
      handlers.get('wiki.open')({ libraryId: 'docs', id }),
      handlers.get('wiki.scan')({ libraryId: 'docs' })
    ])
    assert.deepEqual(opened, { workspaceId: 'folder', path: 'wiki/manual/a.md' })
    assert.equal(scan.started, true)
  } finally {
    if (previous === undefined) {
      delete process.env[variable]
    } else {
      process.env[variable] = previous
    }
    await deactivate()
  }
})

test('a corrupt failure cache does not block reconciliation or hide filesystem errors', async (t) => {
  const { root, lib, raw } = await fixture(t)
  const file = join(root, 'failures.json')
  await raw('a', 'raw')
  await writeFile(file, '{"version":')
  await lib.round()
  assert.equal(lib.status.indexed, 1)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, entries: {} })
  await unlink(file)
  await mkdir(file)
  await assert.rejects(lib.round(), /Unsafe file/)
})
