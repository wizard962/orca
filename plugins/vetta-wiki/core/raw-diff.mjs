// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
function isEmptyDiff(diff) {
  return (
    diff.added.length === 0 &&
    diff.moved.length === 0 &&
    diff.changed.length === 0 &&
    diff.deleted.length === 0
  )
}
function diffNeedsProcessing(diff) {
  return diff.added.length > 0 || diff.changed.length > 0
}
function diffRaws(prior, current) {
  const livePrior = prior.filter((p) => p.orphaned_at == null)
  const remainingPrior = new Map()
  for (const p of livePrior) {
    remainingPrior.set(p.id, p)
  }
  const matchedCurrent = new Set()
  const diff = { added: [], moved: [], changed: [], deleted: [] }
  const findPrior = (predicate) => {
    for (const p of remainingPrior.values()) {
      if (predicate(p)) {
        return p
      }
    }
    return void 0
  }
  current.forEach((c, i) => {
    const p = findPrior(
      (p2) => p2.source_path === c.source_path && p2.source_hash === c.source_hash
    )
    if (p) {
      remainingPrior.delete(p.id)
      matchedCurrent.add(i)
    }
  })
  current.forEach((c, i) => {
    if (matchedCurrent.has(i)) {
      return
    }
    const p = findPrior((p2) => p2.source_hash === c.source_hash)
    if (p) {
      remainingPrior.delete(p.id)
      matchedCurrent.add(i)
      diff.moved.push({
        type: 'moved',
        id: p.id,
        from: p.source_path,
        to: c.source_path,
        source: c.source,
        source_hash: c.source_hash
      })
    }
  })
  current.forEach((c, i) => {
    if (matchedCurrent.has(i)) {
      return
    }
    const p = findPrior((p2) => p2.source_path === c.source_path)
    if (p) {
      remainingPrior.delete(p.id)
      matchedCurrent.add(i)
      diff.changed.push({
        type: 'changed',
        id: p.id,
        source_path: c.source_path,
        oldHash: p.source_hash,
        newHash: c.source_hash,
        source: c.source
      })
    }
  })
  current.forEach((c, i) => {
    if (matchedCurrent.has(i)) {
      return
    }
    diff.added.push({ type: 'added', raw: c })
  })
  for (const p of remainingPrior.values()) {
    diff.deleted.push({
      type: 'deleted',
      id: p.id,
      source_path: p.source_path,
      source_hash: p.source_hash
    })
  }
  return diff
}
function planOrphans(manifest, diff, roundStartedAt) {
  const toReap = manifest.pages.filter(
    (p) => p.orphaned_at != null && p.orphaned_at < roundStartedAt
  )
  return { toReap, toMark: diff.deleted }
}
export { diffNeedsProcessing, diffRaws, isEmptyDiff, planOrphans }
