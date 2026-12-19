// Run with Node 24 from the checkout root. Never inherit a live Orca session or provider credentials.
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { darwinCensus } from '../../../config/scripts/performance/fleet-gate/fleet-gate-darwin-census.mjs'

const [helper, destination] = process.argv.slice(2)
if (!destination || process.platform !== 'darwin') {
  throw new Error('Expected macOS, --census helper path and new output path')
}
async function waitForReady(stdout) {
  for await (const line of createInterface({ input: stdout })) {
    let payload
    try {
      payload = JSON.parse(line)
    } catch {
      continue
    }
    if (payload?.type === 'orca_server_ready') {
      return payload
    }
  }
  throw new Error('server exited before ready')
}

async function run(home) {
  const profile = join(home, 'profile')
  const enabled = process.env.ORCA_RESOURCE_RECORDER === '1'
  const env = {
    HOME: home,
    TMPDIR: home,
    PATH: process.env.PATH,
    SHELL: '/bin/sh',
    ORCA_USER_DATA: profile,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_RESOURCE_RECORDER: enabled ? '1' : '0'
  }
  const start = performance.now()
  const child = spawn(
    process.execPath,
    [
      '--import',
      resolve(import.meta.dirname, 'orcad-resource-probe.mjs'),
      resolve('out/orcad/orcad-server.js'),
      '--bind',
      '127.0.0.1',
      '--port',
      '0',
      '--json'
    ],
    { cwd: home, env, stdio: ['ignore', 'pipe', 'ignore'] }
  )
  const exited = once(child, 'exit')
  const timeout = setTimeout(() => child.kill('SIGKILL'), 90000)
  const result = {
    version: 1,
    enabled,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    samples: [],
    reads: []
  }
  try {
    const ready = await Promise.race([
      waitForReady(child.stdout),
      exited.then(() => {
        throw new Error('server exited before ready')
      })
    ])
    if (ready.health.pid !== child.pid || !ready.boundEndpoint.startsWith('ws://127.0.0.1:')) {
      throw new Error('Unexpected server identity')
    }
    result.readyMs = performance.now() - start
    const roots = [{ pid: child.pid, type: 'Orcad' }]
    const daemon = ready.health.terminalDaemon
    result.daemonState = daemon?.state ?? 'unknown'
    // A failed PTY self-test can leave a live daemon with existing sessions.
    if (Number.isSafeInteger(daemon?.pid) && daemon.pid > 0 && daemon.pid !== child.pid) {
      roots.push({ pid: daemon.pid, type: 'Daemon' })
    }
    function sample() {
      const ledger = darwinCensus(helper, roots)
      for (const root of roots) {
        root.start ??= ledger.inventory.find((row) => row.pid === root.pid)?.start
      }
      result.samples.push(ledger)
    }
    sample()
    const code = new URL(ready.pairing.url).searchParams.get('code')
    if (!code) {
      throw new Error('No pairing code')
    }
    async function read() {
      const t = performance.now()
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [resolve('out/cli/index.js'), 'status', '--pairing-code', code, '--json'],
        { cwd: home, env, timeout: 12000 }
      ).catch(() => {
        throw new Error('Isolated CLI status failed')
      })
      if (!JSON.parse(stdout).ok) {
        throw new Error('status failed')
      }
      result.reads.push(performance.now() - t)
    }
    await read()
    result.firstStatusMs = performance.now() - start
    for (let i = 0; i < 3; i++) {
      await Promise.all([read(), read()])
    }
    sample()
    for (let i = 0; i < 6; i++) {
      await sleep(5000)
      sample()
    }
  } finally {
    child.kill('SIGTERM')
    await exited.finally(() => clearTimeout(timeout))
  }
  const [status, signal] = await exited
  if (status !== 0) {
    throw new Error(`Unclean shutdown ${String(signal ?? status)}`)
  }
  if (enabled) {
    result.recorder = JSON.parse(readFileSync(join(profile, 'recorder.json'), 'utf8'))
  }
  writeFileSync(destination, JSON.stringify(result, null, 2), { flag: 'wx', mode: 0o600 })
}
const home = mkdtempSync(join(tmpdir(), 'orca-p0-'))
try {
  await run(home)
} finally {
  rmSync(home, { recursive: true, force: true })
}
