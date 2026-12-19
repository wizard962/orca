import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  DAEMON_PROTOCOL_SOURCE_PATH,
  parseDaemonProtocolFacts
} from '../../../../config/scripts/daemon-protocol/schema-facts/daemon-protocol-facts.mjs'
import { readDaemonPids } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-copies.mjs'

export async function withDaemon(fixture, env, launch) {
  const root = resolve(import.meta.dirname, '../../../..')
  const require = createRequire(import.meta.url)
  const { protocolVersion } = parseDaemonProtocolFacts(
    readFileSync(join(root, DAEMON_PROTOCOL_SOURCE_PATH), 'utf8')
  )
  const dir = join(fixture, 'daemon')
  mkdirSync(dir)
  const base = join(dir, `daemon-v${protocolVersion}`)
  const entry = join(root, 'out/main/daemon-entry.js')
  const electron = require('electron')
  const child = spawn(
    electron,
    [
      entry,
      '--socket',
      `${base}.sock`,
      '--token',
      `${base}.token`,
      '--pid-record',
      `${base}.pid`,
      '--launch-nonce',
      randomUUID(),
      '--entry-path',
      entry,
      '--app-version',
      require('../../../../package.json').version,
      '--spawner-exec-path',
      electron
    ],
    {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1', ORCA_E2E_USER_DATA_DIR: fixture },
      stdio: 'inherit'
    }
  )
  try {
    const deadline = Date.now() + 15000
    while (!readDaemonPids(fixture).includes(child.pid)) {
      if (child.exitCode !== null || child.signalCode || Date.now() > deadline) {
        throw new Error('Fixture daemon not ready')
      }
      await sleep(100)
    }
    const raw = launch()
    if (!raw.iterations[0].events.some((e) => e.event === 'daemon-current-ready')) {
      throw new Error('No daemon readiness milestone')
    }
    return raw
  } finally {
    child.kill('SIGTERM')
  }
}
