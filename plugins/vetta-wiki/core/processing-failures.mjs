// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
const KB_MAX_PROCESSING_ATTEMPTS = 3
const EMPTY_FAILURES = { version: 1, entries: {} }
function attemptedFiles(diff) {
  return [
    ...diff.added.map((a) => ({ source_hash: a.raw.source_hash, source_path: a.raw.source_path })),
    ...diff.changed.map((c) => ({ source_hash: c.newHash, source_path: c.source_path }))
  ]
}
function quarantinedPaths(failures, currentRaws) {
  const set = new Set()
  for (const [path, entry] of Object.entries(failures.entries)) {
    if (entry.quarantined && currentRaws.get(path) === entry.source_hash) {
      set.add(path)
    }
  }
  return set
}
function applyQuarantine(diff, quarantined) {
  if (quarantined.size === 0) {
    return diff
  }
  return {
    added: diff.added.filter((a) => !quarantined.has(a.raw.source_path)),
    changed: diff.changed.filter((c) => !quarantined.has(c.source_path)),
    moved: diff.moved,
    deleted: diff.deleted
  }
}
function reconcileFailures(input) {
  const {
    failures,
    attempted,
    presentByPath,
    currentRaws,
    now,
    threshold = KB_MAX_PROCESSING_ATTEMPTS
  } = input
  const entries = { ...failures.entries }
  for (const file of attempted) {
    if (presentByPath.get(file.source_path) === file.source_hash) {
      delete entries[file.source_path]
      continue
    }
    const prior = entries[file.source_path]
    const prev = prior?.source_hash === file.source_hash ? prior : undefined
    const attempts = (prev?.attempts ?? 0) + 1
    entries[file.source_path] = {
      source_hash: file.source_hash,
      source_path: file.source_path,
      attempts,
      first_failed_at: prev?.first_failed_at ?? now,
      last_failed_at: now,
      quarantined: attempts >= threshold
    }
  }
  for (const [path, entry] of Object.entries(entries)) {
    const cur = currentRaws.get(path)
    if (cur === void 0 || cur !== entry.source_hash) {
      delete entries[path]
    }
  }
  return { version: 1, entries }
}
function clearFailures(failures, paths) {
  if (!paths) {
    return { version: 1, entries: {} }
  }
  const entries = { ...failures.entries }
  for (const path of paths) {
    delete entries[path]
  }
  return { version: 1, entries }
}
export {
  EMPTY_FAILURES,
  KB_MAX_PROCESSING_ATTEMPTS,
  applyQuarantine,
  attemptedFiles,
  clearFailures,
  quarantinedPaths,
  reconcileFailures
}
