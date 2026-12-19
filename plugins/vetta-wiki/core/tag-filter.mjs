// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
const hasAll = (tagSet, required) => required.every((t) => tagSet.has(t))
const hasAny = (tagSet, candidates) => candidates.some((t) => tagSet.has(t))
const hasNone = (tagSet, excluded) => !excluded.some((t) => tagSet.has(t))
function filterByTags(pages, query) {
  const all = query.all ?? []
  const any = query.any ?? []
  const none = query.none ?? []
  const result = []
  for (const page of pages) {
    const tagSet = new Set(page.tags)
    if (all.length > 0 && !hasAll(tagSet, all)) {
      continue
    }
    if (any.length > 0 && !hasAny(tagSet, any)) {
      continue
    }
    if (none.length > 0 && !hasNone(tagSet, none)) {
      continue
    }
    result.push(page.id)
  }
  return result
}
export { filterByTags }
