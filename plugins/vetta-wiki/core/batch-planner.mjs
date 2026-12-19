// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
export function planProcessingBatches(diff, sizes, options) {
  const items = [
    ...diff.added.map((a) => ({ sortKey: a.raw.source_path, size: a.raw.size, added: a })),
    ...diff.changed.map((c) => ({
      sortKey: c.source_path,
      size: sizes.get(c.source_path) ?? 0,
      changed: c
    }))
  ]
  items.sort((a, b) => a.sortKey.localeCompare(b.sortKey))
  const maxFiles = Math.max(1, Math.floor(options.maxFilesPerBatch))
  const maxBytes = Math.max(1, Math.floor(options.maxBytesPerBatch))
  const batches = []
  let cur = null
  let curFiles = 0
  let curBytes = 0
  const startBatch = () => {
    const b = { added: [], moved: [], changed: [], deleted: [] }
    batches.push(b)
    curFiles = 0
    curBytes = 0
    return b
  }
  for (const item of items) {
    if (cur && curFiles >= 1 && (curFiles + 1 > maxFiles || curBytes + item.size > maxBytes)) {
      cur = null
    }
    if (!cur) {
      cur = startBatch()
    }
    if (item.added) {
      cur.added.push(item.added)
    }
    if (item.changed) {
      cur.changed.push(item.changed)
    }
    curFiles += 1
    curBytes += item.size
  }
  return batches
}
