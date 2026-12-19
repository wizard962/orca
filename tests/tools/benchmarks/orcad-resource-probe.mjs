// Loaded only by the isolated benchmark. Child processes inherit execArgv.
import { channel } from 'node:diagnostics_channel'
import { basename, join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { isMainThread } from 'node:worker_threads'
import { createRecorder } from '../../../config/scripts/performance/fleet-gate/fleet-gate-resource-recorder.mjs'

if (
  isMainThread &&
  basename(process.argv[1] ?? '') === 'orcad-server.js' &&
  process.env.ORCA_RESOURCE_RECORDER === '1'
) {
  const delay = monitorEventLoopDelay({ resolution: 25 })
  delay.enable()
  let gitSpawns = 0
  channel('child_process').subscribe(({ process: child }) => {
    if (/^git(?:\.exe)?$/i.test(basename(child.spawnfile ?? ''))) {
      child.once('spawn', () => {
        gitSpawns++
      })
    }
  })
  const recorder = createRecorder(() => {
    const { rss, heapUsed, external } = process.memoryUsage()
    const { user, system } = process.cpuUsage()
    const watchers = process
      .getActiveResourcesInfo()
      .filter((name) => name === 'FSEventWrap' || name === 'StatWatcher').length
    const lagMs = Math.max(0, delay.max / 1e6 - 25)
    delay.reset()
    return { rss, heapUsed, external, cpuUs: user + system, watchers, lagMs, gitSpawns }
  })
  setInterval(() => void recorder.sample(), 5000).unref()
  process.once('exit', () =>
    writeFileSync(
      join(process.env.ORCA_USER_DATA, 'recorder.json'),
      JSON.stringify(recorder.snapshot()),
      { flag: 'wx', mode: 0o600 }
    )
  )
}
