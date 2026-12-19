// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
function toManifestEntry(page) {
  return {
    id: page.frontmatter.id,
    path: page.path,
    source_path: page.frontmatter.source_path,
    source_hash: page.frontmatter.source_hash,
    orphaned_at: page.frontmatter.orphaned_at
  }
}
function rebuildManifest(pages) {
  const entries = pages.map(toManifestEntry).sort((a, b) => a.id.localeCompare(b.id))
  return { version: 1, pages: entries }
}
function rebuildTagsIndex(pages) {
  const tagToIds = new Map()
  for (const { frontmatter } of pages) {
    if (frontmatter.orphaned_at != null) {
      continue
    }
    for (const tag of frontmatter.tags) {
      let set = tagToIds.get(tag)
      if (!set) {
        set = new Set()
        tagToIds.set(tag, set)
      }
      set.add(frontmatter.id)
    }
  }
  const tags = Object.create(null)
  for (const tag of [...tagToIds.keys()].sort()) {
    tags[tag] = [...tagToIds.get(tag)].sort()
  }
  return { version: 1, tags }
}
export { rebuildManifest, rebuildTagsIndex }
