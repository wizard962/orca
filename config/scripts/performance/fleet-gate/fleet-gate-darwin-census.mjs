import { execFileSync } from 'node:child_process'
import { processLedgers } from './fleet-gate-process-ledger.mjs'

export function darwinCensus(helper, roots) {
  if (!roots.length) {
    return null
  }
  const started = performance.now()
  const table = new Map()
  const children = new Map()
  const output = execFileSync(helper, ['--census'], {
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 4194304
  })
  for (const line of output.trim().split('\n')) {
    if (!/^[1-9]\d*(?: \d+){5}$/.test(line)) {
      continue
    }
    const [id, parent, start, footprint, rss, cpu] = line.split(' ')
    const pid = Number(id),
      ppid = Number(parent)
    table.set(pid, {
      pid,
      ppid,
      start,
      footprintBytes: Number(footprint),
      rssBytes: Number(rss),
      cpuNs: Number(cpu)
    })
    if (!children.has(ppid)) {
      children.set(ppid, [])
    }
    children.get(ppid).push(pid)
  }
  const queue = new Map(roots.map((row) => [row.pid, row]))
  const inventory = []
  for (const [pid, root] of queue) {
    const row = table.get(pid)
    if (!row || (root.start && root.start !== row.start)) {
      inventory.push({ ...root, footprintBytes: null })
      continue
    }
    inventory.push({ ...row, type: root.type })
    for (const child of children.get(pid) ?? []) {
      if (!queue.has(child) && BigInt(table.get(child).start) >= BigInt(row.start)) {
        queue.set(child, { pid: child, type: 'Unknown' })
      }
    }
  }
  return {
    ...processLedgers(inventory, 'footprintBytes')[0],
    source: 'proc_pid_rusage',
    sampledAt: Date.now(),
    scanMs: performance.now() - started
  }
}
