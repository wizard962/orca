// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
function normalizeTags(tags) {
  const seen = new Set()
  const out = []
  for (const raw of tags) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, ' ')
    if (t === '' || seen.has(t)) {
      continue
    }
    seen.add(t)
    out.push(t)
  }
  return out
}
function resolveUpsert(input, lookup, now, genId) {
  const existing =
    (input.id != null ? lookup.byId(input.id) : void 0) ??
    lookup.bySource(input.source_hash, input.source_path)
  const frontmatter = {
    id: existing?.id ?? genId(),
    source: input.source,
    source_path: input.source_path,
    source_hash: input.source_hash,
    tags: normalizeTags(input.tags),
    title: input.title,
    summary: input.summary,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    orphaned_at: null
  }
  return existing
    ? { action: 'update', id: existing.id, frontmatter }
    : { action: 'create', frontmatter }
}
export { resolveUpsert }
