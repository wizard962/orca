// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
const newNode = () => ({ folders: new Map(), pages: [] })
const HEADER =
  '# 知识库目录\n\n> 自动生成（镜像 wiki 树 + frontmatter）。请勿手改：每轮加工后据 frontmatter 重建。\n'
function renderNode(node, depth, lines) {
  const indent = '  '.repeat(depth)
  for (const name of [...node.folders.keys()].sort((a, b) => a.localeCompare(b))) {
    lines.push(`${indent}- **${name}/**`)
    renderNode(node.folders.get(name), depth + 1, lines)
  }
  for (const leaf of [...node.pages].sort(
    (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  )) {
    const summary = leaf.summary.trim()
    const tail = summary ? ` — ${summary} \`[[${leaf.id}]]\`` : ` \`[[${leaf.id}]]\``
    lines.push(`${indent}- **${leaf.title}**${tail}`)
  }
}
function buildIndexMap(pages) {
  const root = newNode()
  for (const { frontmatter, path } of pages) {
    if (frontmatter.orphaned_at != null) {
      continue
    }
    const segments = path.split('/')
    let node = root
    for (const folder of segments.slice(0, -1)) {
      let child = node.folders.get(folder)
      if (!child) {
        child = newNode()
        node.folders.set(folder, child)
      }
      node = child
    }
    node.pages.push({ title: frontmatter.title, summary: frontmatter.summary, id: frontmatter.id })
  }
  const lines = []
  renderNode(root, 0, lines)
  const body = lines.length > 0 ? lines.join('\n') : '_（暂无页面）_'
  return `${HEADER}
${body}
`
}
export { buildIndexMap }
