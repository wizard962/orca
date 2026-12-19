import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runBenchmarkComparisonCli } from '../../../../config/scripts/performance/measurement/compare-benchmark-artifacts.mjs'
import { save } from './scenarios.mjs'

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  const n = sorted.length
  if (!n) {
    return { n, median: null, min: null, max: null }
  }
  return {
    n,
    median: (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2,
    min: sorted[0],
    max: sorted.at(-1)
  }
}

function series(points, key, alreadySettled = false) {
  const rows = points.filter((p) => Number.isFinite(p.at) && Number.isFinite(p[key]))
  const values = rows.map((p) => p[key])
  const steady = alreadySettled ? rows : rows.slice(Math.floor(rows.length / 2))
  const hours = steady.map((p) => (p.at - steady[0].at) / 3600000)
  const mean = hours.reduce((a, b) => a + b, 0) / Math.max(1, hours.length)
  const variance = hours.reduce((sum, h) => sum + (h - mean) ** 2, 0)
  const slope =
    steady.length >= 3 && variance > 0
      ? steady.reduce((sum, p, i) => sum + (hours[i] - mean) * p[key], 0) / variance
      : null
  const all = stats(values)
  return {
    ...all,
    peak: all.max,
    steadyMedian: stats(steady.map((p) => p[key])).median,
    slopePerHour: slope
  }
}

function metrics(scene, raw) {
  if (raw.iterations) {
    const p = raw.iterations[0].phases
    return {
      totalToDidFinishLoadMs: p.totalToDidFinishLoad,
      totalToWorkspaceReadyMs: p.totalToWorkspaceReady,
      maxEventLoopStallMs: p.maxEventLoopStallMs,
      daemonInitMs: p.daemonInitTotal ?? p.daemonInitMs
    }
  }
  if (scene === 'idle') {
    return {
      totalCpuPercent: series(raw.samples, 'totalCpuPercent'),
      totalRssBytes: series(raw.samples, 'totalRssBytes'),
      cpuSecondsPerMinute: raw.summary.total.meanCpuPercent * 0.6
    }
  }
  if (scene === 'jank') {
    return {
      maxGapMs: raw.totals.maxGapMs,
      gapsOver250: raw.totals.gapsOver250Ms,
      spawnsPerMinute: raw.totals.spawnsPerMinute
    }
  }
  if (scene === 'stream') {
    return {
      rendererHeapBytes: series(raw.samples, 'heap'),
      ...Object.fromEntries(
        (raw.resources ?? []).map((r) => [
          `${r.phase}.rendererPrivateBytes`,
          r.rendererPrivateBytes
        ])
      )
    }
  }
  if (scene === 'chat') {
    return { lowMb: raw.lowMb, highMb: raw.highMb }
  }
  if (scene === 'soak') {
    return { totalMb: series(raw.checkpoints.slice(1), 'totalMb', true) }
  }
  if (scene === 'resource' || scene.startsWith('park')) {
    return Object.fromEntries(
      Object.entries(raw.states).flatMap(([arm, state]) =>
        [
          'paneManagerCount',
          'attachedWebglContexts',
          'cdpJsHeapUsedMB',
          'rendererPrivateBytes'
        ].map((k) => [
          `${arm}.${k}`,
          k === 'rendererPrivateBytes' ? state.resources?.rendererPrivateBytes : state[k]
        ])
      )
    )
  }
  const result = {}
  for (const [arm, rows] of Object.entries(raw.arms)) {
    for (const key of ['activationMs', 'ptyBindMs', 'paintSettleMs']) {
      const values = rows
        .filter((p) => p.parkedConfirmed === (arm === 'cold'))
        .map((p) => p[key])
        .filter(Number.isFinite)
        .sort((a, b) => a - b)
      result[`${arm}.${key}`] = stats(values).median
      result[`${arm}.p95.${key}`] =
        values.length >= 100 ? values[Math.ceil(values.length * 0.95) - 1] : null
    }
  }
  return result
}

export function round(scene, label, runs, required, smoke) {
  const summary = {}
  const distributions = {}
  const seriesByRun = []
  const issues = []
  for (const raw of runs) {
    if (raw.incomplete?.length || raw.cleanupErrors?.length || raw.status === 'failed') {
      issues.push('incomplete run')
    }
    if (scene === 'jank' && raw.reportCount < 11) {
      issues.push('missing probe windows')
    }
    if (scene === 'idle' && raw.samples.length < 100) {
      issues.push('short series')
    }
    if (
      scene === 'reveal' &&
      ['cold', 'warm'].some(
        (arm) =>
          raw.arms[arm].length < 100 ||
          raw.arms[arm].some((p) => p.parkedConfirmed !== (arm === 'cold'))
      )
    ) {
      issues.push('unverified parking')
    }
    const row = {}
    for (const [key, value] of Object.entries(metrics(scene, raw))) {
      if (value && typeof value === 'object') {
        row[key] = value
        for (const field of ['peak', 'steadyMedian', 'slopePerHour']) {
          ;(distributions[`${key}.${field}`] ??= []).push(value[field])
        }
      } else {
        ;(distributions[key] ??= []).push(value)
      }
    }
    seriesByRun.push(row)
  }
  for (const [key, values] of Object.entries(distributions)) {
    const s = stats(values)
    distributions[key] = s
    if (s.n < runs.length && (key.includes('.p95.') || key.endsWith('.slopePerHour'))) {
      issues.push('insufficient samples')
    }
    if (s.n === runs.length) {
      summary[key] = s.median
    }
  }
  if (smoke || runs.length < required) {
    issues.push('insufficient samples')
  }
  if (scene.startsWith('park')) {
    issues.push('verify output continuity and replay separately')
  }
  if (scene === 'resource') {
    issues.push('shortened delay, OFF then ON only')
  }
  if (scene === 'jank') {
    issues.push('headless harness only')
  }
  if (scene.startsWith('restore')) {
    issues.push('verify restored windows and tabs independently')
  }
  if (scene === 'daemon' && !Number.isFinite(summary.daemonInitMs)) {
    issues.push('missing daemon init')
  }
  if (!Object.keys(summary).length) {
    issues.push('no complete metrics')
  }
  return {
    label,
    scene,
    required,
    count: runs.length,
    issues: [...new Set(issues)],
    summary,
    distributions,
    seriesByRun
  }
}

export function report(dir, meta, a, b) {
  const path = (name) => join(dir, name)
  const noise = {}
  const rows = [
    '|Metric|A1 median [min, max] (n)|A2 median [min, max] (n)|Absolute noise|',
    '|---|---|---|---|'
  ]
  const fmt = (n) => (Number.isFinite(n) ? Number(n.toPrecision(6)) : '—')
  const cell = (s) => (s?.n ? `${fmt(s.median)} [${fmt(s.min)}, ${fmt(s.max)}] (${s.n})` : '—')
  for (const key of new Set([...Object.keys(a.distributions), ...Object.keys(b.distributions)])) {
    const gap = Math.abs(a.summary[key] - b.summary[key])
    noise[key] = Number.isFinite(gap) ? gap : null
    rows.push(
      `|${[key, cell(a.distributions[key]), cell(b.distributions[key]), fmt(gap)].join('|')}|`
    )
  }
  const issues = [...new Set([...a.issues, ...b.issues])]
  const verdict = issues.length
    ? `Unconfirmed — ${issues.join(', ')}`
    : 'A/A measured, no improvement claim'
  save(path('baseline.json'), {
    ...meta,
    verdict,
    noise,
    noisePercent: Object.fromEntries(
      Object.entries(noise).map(([key, gap]) => [
        key,
        gap !== null && a.summary[key] > 0 ? (gap / a.summary[key]) * 100 : null
      ])
    ),
    rounds: [a, b]
  })
  writeFileSync(
    path('baseline.md'),
    `${[
      `# ${meta.scene} A/A`,
      verdict,
      `Build ${meta.commit} · ${meta.platform} ${meta.release} ${meta.arch} · ${meta.cpu} · Electron ${meta.electron} · ${meta.conditions}`,
      rows.join('\n'),
      'Release +1/5/15 min, first input and correctness require separate evidence.'
    ].join('\n\n')}\n`
  )
  if (Object.values(noise).some(Number.isFinite)) {
    runBenchmarkComparisonCli({
      stdout: { write() {} },
      argv: [
        '--baseline',
        path('A1.json'),
        '--candidate',
        path('A2.json'),
        '--output',
        path('compare.md'),
        '--json-output',
        path('compare.json')
      ]
    })
  }
}
