const groups = new Map([
  ...[
    'Browser',
    'Tab',
    'Renderer',
    'GPU',
    'Utility',
    'Node',
    'Daemon',
    'Orcad',
    'Backend',
    'Serve'
  ].map((type) => [type, 'core']),
  ['Guest', 'content'],
  ['PluginWorker', 'content'],
  ['ProviderExec', 'tasks'],
  ['Terminal', 'tasks']
])

// A ledger belongs to one instant. Host labels are opaque run-local IDs, including WSL guests.
export function processLedgers(rows, field) {
  const hosts = new Map()
  for (const row of rows) {
    const host = row.host ?? 'local'
    if (!hosts.has(host)) {
      hosts.set(host, new Map())
    }
    const entries = hosts.get(host)
    const key = JSON.stringify([row.pid, row.start])
    if (!entries.has(key)) {
      entries.set(key, { ...row, group: groups.get(row.type) ?? 'unknown' })
    }
  }
  return Array.from(hosts, ([host, entries]) => {
    const inventory = [...entries.values()]
    const totals = { core: 0, content: 0, tasks: 0, unknown: 0 }
    let missing = 0
    for (const row of inventory) {
      if (row.start == null || !Number.isFinite(row[field]) || row[field] < 0) {
        totals[row.group] = null
        missing++
      } else if (totals[row.group] !== null) {
        totals[row.group] += row[field]
      }
    }
    return {
      host,
      field,
      inventory,
      totals,
      missing,
      inclusive: missing ? null : Object.values(totals).reduce((sum, n) => sum + n, 0)
    }
  })
}

export function parseRollup(text) {
  const mb = (field) => {
    const value = new RegExp(`^${field}:\\s+(\\d+) kB`, 'm').exec(text)?.[1]
    return value === undefined ? null : Number(value) / 1024
  }
  const pssMb = mb('Pss'),
    swapPssMb = mb('SwapPss'),
    clean = mb('Private_Clean'),
    dirty = mb('Private_Dirty')
  return {
    pssMb,
    swapPssMb,
    ussMb: clean === null || dirty === null ? null : clean + dirty,
    chargedMb: pssMb === null || swapPssMb === null ? null : pssMb + swapPssMb
  }
}
