import { expect, it } from 'vitest'
import { processLedgers, parseRollup } from './fleet-gate-process-ledger.mjs'
import { darwinCensus } from './fleet-gate-darwin-census.mjs'
import {
  platformMemory,
  parseWindowsCounters,
  parseDarwinTop
} from './fleet-gate-platform-memory.mjs'

it('keeps remote hosts and WSL separate and attributes a shared process only once per lifetime', () => {
  const main = { pid: 7, start: '100', type: 'Browser', bytes: 200 }
  const [local, remote, wsl] = processLedgers(
    [
      main,
      { ...main, type: 'Guest' },
      { ...main, start: '101', type: 'PluginWorker', bytes: 30 },
      { ...main, pid: 9, type: 'Terminal', bytes: 12 },
      { ...main, pid: 10, type: 'Unrecognized', bytes: 4 },
      { ...main, host: 'remote' },
      { ...main, host: 'wsl', bytes: null }
    ],
    'bytes'
  )
  expect(local.totals).toEqual({ core: 200, content: 30, tasks: 12, unknown: 4 })
  expect(local.inclusive).toBe(246)
  expect(remote.inclusive).toBe(200)
  expect(wsl).toMatchObject({ missing: 1, inclusive: null, totals: { core: null } })
})

it('separates proportional resident, swapped, and private pages and preserves missing fields', () => {
  expect(
    parseRollup('Pss: 2048 kB\nSwapPss: 512 kB\nPrivate_Clean: 256 kB\nPrivate_Dirty: 512 kB')
  ).toEqual({ pssMb: 2, swapPssMb: 0.5, ussMb: 0.75, chargedMb: 2.5 })
  expect(parseRollup('Pss: 1024 kB')).toEqual({
    pssMb: 1,
    swapPssMb: null,
    ussMb: null,
    chargedMb: null
  })
})

it('joins counters by Windows instance, preserving a measured zero and missing commit', () => {
  const table =
    parseWindowsCounters(String.raw`"(PDH-CSV 4.0)","\\H\Process(node)\ID Process","\\H\Process(node#1)\ID Process","\\H\Process(node#1)\Working Set - Private","\\H\Process(node)\Private Bytes"
"time","42","43","0","1234"`)
  expect(table.get(42)).toEqual({ pid: 42, privateCommitBytes: 1234 })
  expect(table.get(43)).toEqual({ pid: 43, privateWorkingSetBytes: 0 })
})

it('keeps compressed pages separate from footprint', () => {
  const table = parseDarwinTop('99 20M 20K\nPID MEM CMPRS\n40 3.5M+ 10K')
  expect(table.has(99)).toBe(false)
  expect(table.get(40)).toEqual({
    footprintBytes: 3670016,
    compressedBytes: 10240
  })
})

it('omits blank Windows counters and ignores aggregate instances', () => {
  const rows =
    parseWindowsCounters(String.raw`"(PDH-CSV 4.0)","\\H\Process(node)\ID Process","\\H\Process(node)\Private Bytes","\\H\Process(node)\Working Set - Private","\\H\Process(_Total)\ID Process","\\H\Process(_Total)\Private Bytes"
"time","42"," ","  ","99","1000"`)
  expect([...rows.values()]).toEqual([{ pid: 42 }])
})

it('does not interpret an empty inventory as measured zero', () => {
  expect(platformMemory([])).toBeNull()
  expect(darwinCensus('', [])).toBeNull()
})
