import { isAbsolute, relative, sep } from 'node:path'
import { realpath } from 'node:fs/promises'
import { AgentRunner } from './agent.mjs'
import { Library } from './library.mjs'
import { directory, filePath } from './store.mjs'
import { call, listen } from './mcp.mjs'

let shutdown
function inside(parent, child) {
  const rel = relative(parent, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}
export async function register(configs, storage, notify) {
  if (!Array.isArray(configs)) {
    throw new Error('知识库配置应为 JSON 数组')
  }
  const libraries = new Map()
  for (const config of configs) {
    if (
      typeof config?.id !== 'string' ||
      !/^[\w-]{1,64}$/.test(config.id) ||
      libraries.has(config.id) ||
      !isAbsolute(config.root)
    ) {
      throw new Error('请检查知识库 ID 和绝对路径')
    }
    const root = await realpath(config.root)
    if ([...libraries.values()].some((lib) => inside(lib.root, root) || inside(root, lib.root))) {
      throw new Error('知识库目录不能重叠')
    }
    if (
      config.agent &&
      (typeof config.agent !== 'string' ||
        typeof config.worktree !== 'string' ||
        !config.worktree.trim() ||
        ['current', 'active'].includes(config.worktree))
    ) {
      throw new Error('请指定固定工作区')
    }
    await directory(root, ['raws'])
    libraries.set(config.id, new Library({ ...config, root }, new AgentRunner(), storage, notify))
  }
  return libraries
}

export default function activate(orca) {
  let libraries = new Map(),
    close,
    problem = '',
    stopped = false
  const notify = () => {
    if (stopped) {
      return
    }
    const sum = (key) => [...libraries.values()].reduce((n, lib) => n + lib.status[key], 0)
    const error = problem || [...libraries.values()].find((lib) => lib.error)?.error
    const text = libraries.size
      ? `待 ${sum('pending')} · 已索引 ${sum('indexed')} · 失败 ${sum('failed')}`
      : 'Wiki · 未配置'
    void orca.host
      .call('statusBar.update', {
        id: 'progress',
        text,
        tone: error || sum('failed') ? 'warning' : 'neutral',
        tooltip: (error || 'Vetta Wiki').slice(0, 240)
      })
      .catch(() => {})
    orca.panels.post('wiki.changed', {})
  }
  const ready = (async () => {
    const configs = JSON.parse((await orca.settings.get('libraries')) || '[]')
    const registered = await register(configs, orca.storage, notify)
    if (stopped || !registered.size) {
      return
    }
    close = await listen(registered)
    for (const lib of registered.values()) {
      await directory(lib.root, ['wiki'], true)
    }
    libraries = registered
    if (!stopped) {
      for (const lib of libraries.values()) {
        lib.start()
      }
    }
  })()
    .catch(async (e) => {
      problem = e.message
      await close?.()
      close = null
    })
    .finally(notify)
  orca.panels.handle('wiki.view', async ({ libraryId, tag, offset = 0 }) => {
    await ready
    const ids = [...libraries.keys()]
    const id = libraryId || ids[0]
    const lib = libraries.get(id)
    if (!lib) {
      return { ids, error: problem }
    }
    const pages = await call(libraries, 'kb_filter_by_tags', {
      libraryId: id,
      all: tag ? [tag] : []
    })
    const tags = await call(libraries, 'kb_list_available_tags', { libraryId: id })
    return {
      ids,
      id,
      status: lib.status,
      busy: !!lib.running,
      error: lib.error || '',
      auto: !!lib.config.agent,
      tags: tags.slice(0, 499),
      total: pages.length,
      pages: pages.slice(offset, offset + 25).map(({ id, title, summary, tags }) => ({
        id,
        title: title.slice(0, 200),
        summary: summary.slice(0, 400),
        tags: tags.slice(0, 5).map((t) => t.slice(0, 80))
      }))
    }
  })
  orca.panels.handle('wiki.scan', async ({ libraryId, retry }) => {
    await ready
    const lib = libraries.get(libraryId)
    if (!lib) {
      throw new Error('未知知识库')
    }
    lib.trigger(retry === true)
    return { started: true }
  })
  orca.panels.handle('wiki.open', async ({ libraryId, id }) => {
    await ready
    const page = await call(libraries, 'kb_read_page', { libraryId, id })
    const file = await filePath(libraries.get(libraryId).root, `wiki/${page.path}`)
    const { workspaces } = await orca.host.call('workspace.list', {})
    const local = workspaces.filter(
      (w) => (!w.hostId || w.hostId === 'local') && isAbsolute(w.path)
    )
    const canonical = await Promise.all(
      local.map(async (w) => ({
        id: w.id,
        path: await realpath(w.path).catch(() => w.path)
      }))
    )
    const workspace = canonical
      .filter((w) => inside(w.path, file))
      .sort((a, b) => b.path.length - a.path.length)[0]
    if (!workspace) {
      throw new Error('请先将知识库目录添加为 Orca 本地工作区')
    }
    return orca.host.call('editor.open', {
      workspaceId: workspace.id,
      path: relative(workspace.path, file).split(sep).join('/')
    })
  })
  shutdown = async () => {
    stopped = true
    await ready
    await Promise.all([...libraries.values()].map((lib) => lib.stop()))
    await close?.()
  }
}
export async function deactivate() {
  await shutdown?.()
  shutdown = null
}
