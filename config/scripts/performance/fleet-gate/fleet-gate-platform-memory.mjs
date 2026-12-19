import { execFileSync } from 'node:child_process'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import { processLedgers } from './fleet-gate-process-ledger.mjs'

const options = { encoding: 'utf8', timeout: 5000, maxBuffer: 4194304, windowsHide: true }

// Keep the extra host queries in the explicit soak, never on a normal app tick.
export function platformMemory(metrics, platform = process.platform) {
  if (!metrics.length) {
    return null
  }
  let extra = new Map()
  let source = null
  const started = performance.now()
  try {
    if (platform === 'darwin') {
      extra = parseDarwinTop(
        execFileSync('/usr/bin/top', ['-l', '1', '-stats', 'pid,mem,cmprs'], {
          ...options,
          env: { ...process.env, LC_ALL: 'C', LANG: 'C' }
        })
      )
      source = 'top'
    } else if (platform === 'win32') {
      const counters = ['ID Process', 'Working Set - Private', 'Private Bytes'].map(
        (name) => `\\Process(*)\\${name}`
      )
      extra = parseWindowsCounters(
        execFileSync(
          windowsSystem32Binary('typeperf.exe'),
          [...counters, '-sc', '1', '-si', '0'],
          options
        )
      )
      source = 'typeperf'
    }
  } catch {
    // A missing counter stays unknown, including on localized Windows installations.
  }
  const rows = metrics.map((row) => ({ ...row, ...extra.get(row.pid) }))
  const field = platform === 'darwin' ? 'footprintBytes' : 'workingSetKb'
  return {
    ...processLedgers(rows, field)[0],
    source,
    sampledAt: Date.now(),
    scanMs: performance.now() - started
  }
}

function bytes(value) {
  const match = /^([\d.]+)([BKMGT])[+-]?$/.exec(value)
  return match ? Math.round(Number(match[1]) * 1024 ** 'BKMGT'.indexOf(match[2])) : null
}

export function parseDarwinTop(output) {
  const rows = new Map()
  let inTable = false
  for (const line of output.split('\n')) {
    if (!inTable) {
      inTable = /^\s*PID\s+MEM\s+CMPRS\s*$/.test(line)
      continue
    }
    const [pid, mem, compressed] = line.trim().split(/\s+/)
    if (/^\d+$/.test(pid) && mem && compressed) {
      rows.set(Number(pid), { footprintBytes: bytes(mem), compressedBytes: bytes(compressed) })
    }
  }
  return rows
}

export function parseWindowsCounters(output) {
  const rows = new Map()
  const lines = output.split(/\r?\n/)
  const header = lines.findIndex((line) => line.includes('(PDH-CSV'))
  if (header === -1 || !lines[header + 1]) {
    return rows
  }
  const split = (line) => line.trim().slice(1, -1).split('","')
  const fields = split(lines[header]),
    values = split(lines[header + 1])
  if (fields.length !== values.length) {
    return rows
  }
  const instances = new Map()
  for (const [index, field] of fields.entries()) {
    const match = /\\Process\((.*)\)\\(ID Process|Working Set - Private|Private Bytes)$/.exec(field)
    if (!match || match[1] === '_Total' || !values[index]?.trim()) {
      continue
    }
    const value = Number(values[index])
    if (!Number.isFinite(value) || value < 0) {
      continue
    }
    const row = instances.get(match[1]) ?? {}
    if (match[2] === 'ID Process') {
      row.pid = value
    } else if (match[2] === 'Private Bytes') {
      row.privateCommitBytes = value
    } else {
      row.privateWorkingSetBytes = value
    }
    instances.set(match[1], row)
  }
  for (const row of instances.values()) {
    if (row.pid > 0) {
      rows.set(row.pid, row)
    }
  }
  return rows
}
