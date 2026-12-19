import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { acquireEndpoint } from './endpoint.mjs'
import { once } from 'node:events'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { scanWiki } from './store.mjs'
import { filterByTags } from './core/tag-filter.mjs'
import { rebuildTagsIndex } from './core/derived-indexes.mjs'

const string = { type: 'string' }
const strings = { type: 'array', items: string }
function tool(name, description, properties = {}, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { libraryId: string, ...properties },
      required: ['libraryId', ...required],
      additionalProperties: false
    }
  }
}
const tools = [
  tool('kb_status', 'Latest scan counts for a registered library.'),
  tool('kb_list_available_tags', 'List tags and page counts.'),
  tool('kb_filter_by_tags', 'Combine all, any and none with AND. Omit filters to list pages.', {
    all: strings,
    any: strings,
    none: strings
  }),
  tool(
    'kb_read_page',
    'Read by id. Processing only: supply source_path and token instead to read UTF-8 input.',
    { id: string, source_path: string, token: string }
  ),
  tool(
    'kb_write_page',
    'Processing only. Use the assigned source and token, relative .md path and existing id on update.',
    {
      id: string,
      path: string,
      source: string,
      source_hash: string,
      source_path: string,
      token: string,
      tags: { ...strings, maxItems: 5 },
      title: string,
      summary: string,
      body: string
    },
    ['path', 'source', 'source_hash', 'source_path', 'token', 'tags', 'title', 'summary', 'body']
  )
]
export function call(libraries, name, args) {
  const lib = libraries.get(args?.libraryId)
  if (!lib) {
    throw new Error('Unknown libraryId')
  }
  return lib.serial(async () => {
    if (name === 'kb_status') {
      return { ...lib.status, busy: !!lib.running, error: lib.error ?? '' }
    }
    if (name === 'kb_write_page') {
      return lib.write(args)
    }
    if (name === 'kb_read_page' && args.source_path != null) {
      return lib.readRaw(args)
    }
    const { pages } = await scanWiki(lib.root)
    const active = pages.filter((p) => !p.frontmatter.orphaned_at)
    if (name === 'kb_list_available_tags') {
      return Object.entries(rebuildTagsIndex(active).tags).map(([tag, ids]) => ({
        tag,
        count: ids.length
      }))
    }
    if (name === 'kb_read_page') {
      const page = active.find((p) => p.frontmatter.id === args.id)
      if (!page) {
        throw new Error('Unknown page')
      }
      return { path: page.path, frontmatter: page.frontmatter, body: page.body }
    }
    if (name === 'kb_filter_by_tags') {
      const cards = active.map(({ frontmatter, path }) => ({ ...frontmatter, path }))
      const ids = new Set(filterByTags(cards, args))
      return cards.filter((p) => ids.has(p.id))
    }
    throw new Error('Unknown tool')
  })
}

export async function respond(libraries, line) {
  let req
  const error = (code, message) => ({
    jsonrpc: '2.0',
    id: req?.id ?? null,
    error: { code, message }
  })
  try {
    req = JSON.parse(line)
  } catch {
    return error(-32700, 'Parse error')
  }
  if (req?.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return error(-32600, 'Invalid Request')
  }
  if (req.id === undefined) {
    return
  }
  let result
  switch (req.method) {
    case 'initialize':
      result = {
        protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(
          req.params?.protocolVersion
        )
          ? req.params.protocolVersion
          : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'vetta_wiki', version: '1.0.0' }
      }
      break
    case 'ping':
      result = {}
      break
    case 'tools/list':
      result = { tools }
      break
    case 'tools/call':
      try {
        const data = await call(libraries, req.params.name, req.params.arguments)
        result = { content: [{ type: 'text', text: JSON.stringify(data) }] }
      } catch (e) {
        result = { isError: true, content: [{ type: 'text', text: e.message }] }
      }
      break
    default:
      return error(-32601, 'Method not found')
  }
  return { jsonrpc: '2.0', id: req.id, result }
}

async function serve(socket, libraries, key) {
  let authenticated = false
  let frame = Buffer.alloc(128)
  let size = 0
  const deadline = setTimeout(() => socket.destroy(), 5000)
  socket.once('close', () => clearTimeout(deadline))
  // Async iteration applies read backpressure while each request and its reply finish.
  for await (const chunk of socket) {
    let start = 0
    while (start < chunk.length && !socket.destroyed) {
      const end = chunk.indexOf(10, start)
      const part = chunk.subarray(start, end === -1 ? chunk.length : end)
      const needed = size + part.length
      if (needed > (authenticated ? 4 * 1024 * 1024 : 128)) {
        return socket.destroy()
      }
      if (needed > frame.length) {
        const larger = Buffer.alloc(Math.max(needed, Math.min(frame.length * 2, 4 * 1024 * 1024)))
        frame.copy(larger, 0, 0, size)
        frame = larger
      }
      part.copy(frame, size)
      size = needed
      if (end === -1) {
        break
      }
      start = end + 1
      const line = frame.subarray(0, frame[size - 1] === 13 ? size - 1 : size)
      size = 0
      if (!authenticated) {
        if (line.length !== key.length || !timingSafeEqual(line, key)) {
          return socket.destroy()
        }
        clearTimeout(deadline)
        authenticated = true
        continue
      }
      const reply = await respond(libraries, line.toString('utf8'))
      if (reply && !socket.destroyed && socket.writable) {
        await new Promise((resolve, reject) =>
          socket.write(`${JSON.stringify(reply)}\n`, (e) => (e ? reject(e) : resolve()))
        )
      }
    }
  }
  socket.end()
}

export async function listen(libraries, home = homedir()) {
  const endpoint = await acquireEndpoint(home)
  const key = Buffer.from(randomBytes(32).toString('hex'))
  const clients = new Set()
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    clients.add(socket)
    socket.once('close', () => clients.delete(socket))
    socket.on('error', () => socket.destroy())
    void serve(socket, libraries, key).catch(() => socket.destroy())
  })
  server.maxConnections = 64
  server.on('error', (e) => console.error('Wiki MCP listener:', e.message))
  async function close() {
    if (server.listening) {
      const closed = new Promise((resolve) => server.close(resolve))
      for (const client of clients) {
        client.destroy()
      }
      await closed
    }
    await endpoint.release()
  }
  try {
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true })
    await once(server, 'listening')
    await endpoint.publish(server.address().port, key.toString())
    return close
  } catch (e) {
    await close()
    throw e
  }
}
