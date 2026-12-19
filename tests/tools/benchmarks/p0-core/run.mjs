import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { round, report } from './report.mjs'
import { sample, scenes, save, read } from './scenarios.mjs'

const [mode, scene, ...extra] = process.argv.slice(2).filter((arg) => arg !== '--')
const smoke = mode === 'smoke'
if (!['aa', 'smoke'].includes(mode) || !scenes.includes(scene) || extra.length) {
  throw new Error(`Usage: run.mjs aa|smoke ${scenes.join('|')}`)
}
if (process.platform === 'win32' && scene !== 'daemon') {
  throw new Error(
    'POSIX daemon cleanup required. Run the native benchmark in an isolated Windows VM.'
  )
}
const dir = mkdtempSync(join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'p0-'))
console.log(dir)
const required = /^(empty|restore|daemon)/.test(scene) ? 10 : scene === 'soak' ? 2 : 1
const meta = {
  scene,
  mode,
  background: true,
  releaseMinutes: { 1: null, 5: null, 15: null },
  firstInputMs: null,
  sqlQueueDepth: null,
  decodedBytes: null,
  replayBytes: null,
  wake: { powerEvents: null, firstPaintMs: null, gapsOver250: null, maxGapMs: null },
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  platform: os.platform(),
  release: os.release(),
  arch: os.arch(),
  cpu: os.cpus()[0].model,
  cores: os.cpus().length,
  node: process.version,
  electron: read('node_modules/electron/package.json').version,
  conditions: process.env.P0_CONDITIONS ?? 'unverified',
  samples: []
}
if (smoke && !/^(empty|restore|daemon|idle|jank|stream)/.test(scene)) {
  throw new Error('Use aa for full workloads')
}
const rounds = []
for (const label of ['A1', 'A2']) {
  const runs = []
  for (let i = 0; i < (smoke ? 1 : required); i++) {
    const id = `${label}-${i + 1}`
    const work = join(dir, id)
    mkdirSync(work)
    const record = { id, start: new Date(), load: os.loadavg(), freeBytes: os.freemem() }
    meta.samples.push(record)
    save(join(dir, 'run.json'), meta)
    runs.push(await sample(scene, work, smoke))
    record.end = new Date()
    record.endLoad = os.loadavg()
    save(join(dir, 'run.json'), meta)
  }
  const result = round(scene, label, runs, required, smoke)
  if (meta.conditions === 'unverified') {
    result.issues.push('conditions not recorded')
  }
  save(join(dir, `${label}.json`), result)
  rounds.push(result)
}
report(dir, meta, ...rounds)
console.log(dir)
