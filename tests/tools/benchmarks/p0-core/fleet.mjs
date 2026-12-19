import { _electron as electron } from '@stablyai/playwright-test'
import { mkdirSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { waitForAppWindow } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-app-ready.mjs'
import {
  stopCopyDaemons,
  copyProfile
} from '../../../../config/scripts/performance/fleet-gate/fleet-gate-copies.mjs'
import { buildSyntheticFleetSeed } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-synthetic-seed.mjs'
import {
  chatMemoryOnce,
  idleLiveChatCount
} from '../../../../config/scripts/performance/fleet-gate/fleet-gate-chat-memory.mjs'
import {
  appMemorySoakOnce,
  sendTurn,
  showChat
} from '../../../../config/scripts/performance/fleet-gate/fleet-gate-app-memory-soak.mjs'
import {
  createChatBurst,
  pointClaudeAtStub,
  writeClaudeStub
} from '../../../../config/scripts/performance/fleet-gate/fleet-gate-launch-burst.mjs'
import { platformMemory } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-platform-memory.mjs'
import { closeStartupDialogs } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-scenarios.mjs'
import { parking } from './parking.mjs'
import { bounds, read, save } from './scenarios.mjs'

const [scene, dir] = process.argv.slice(2)
if (
  !dir ||
  dir !== process.env.TMPDIR ||
  dir !== process.env.HOME ||
  !['chat', 'soak', 'stream', 'park', 'park-fast'].includes(scene)
) {
  throw new Error('Use the P0 runner')
}
const repoRoot = resolve(import.meta.dirname, '../../../..')
const { commit: sha, mode } = read(join(dirname(dir), 'run.json'))
const started = performance.now()
async function capture(app, page, phase) {
  const memory = await page.evaluate(() => window.api.crashReports.readProcessMemory())
  const windowHandle = await app.browserWindow(page)
  const rendererPid = await windowHandle.evaluate((win) => win.webContents.getOSProcessId())
  await windowHandle.dispose()
  const rows = await app.evaluate(({ app }) =>
    app.getAppMetrics().map(({ pid, creationTime, type, memory }) => ({
      pid,
      start: creationTime,
      type,
      workingSetKb: memory.workingSetSize
    }))
  )
  const ledger = platformMemory(rows)
  return {
    sampleId: basename(dir),
    phase,
    at: Date.now(),
    elapsedMs: performance.now() - started,
    ledger,
    rendererPid,
    rendererPrivateBytes: memory ? memory.privateKB * 1024 : null
  }
}
const seedDir = join(dir, 'seed')
const runDir = join(dir, 'load')
async function launchCopy({ userDataDir, label, extraEnv }) {
  const home = join(userDataDir, 'home')
  mkdirSync(home, { recursive: true })
  const args = ['--password-store=basic', '--use-mock-keychain', repoRoot]
  if (process.platform === 'linux') {
    args.unshift('--ozone-platform=headless')
  }
  const app = await electron.launch({
    args,
    env: {
      ...process.env,
      ...extraEnv,
      HOME: home,
      USERPROFILE: home,
      ORCA_E2E_HOME_DIR: home,
      ORCA_E2E_USER_DATA_DIR: userDataDir,
      NODE_ENV: 'development'
    }
  })
  const child = app.process()
  let closing
  async function shutdown() {
    try {
      await Promise.race([app.close(), sleep(30000, null, { ref: false })])
    } finally {
      if (child.exitCode === null && !child.signalCode) {
        child.kill('SIGKILL')
      }
      await stopCopyDaemons(userDataDir)
    }
  }
  const close = () => (closing ??= shutdown())
  try {
    const page = await waitForAppWindow(app, { label, userDataDir, outDir: dir, stderrTail: [] })
    await page.setViewportSize({ width: bounds.width, height: bounds.height })
    return { app, page, close, capture: (phase) => capture(app, page, phase) }
  } catch (error) {
    await close()
    throw error
  }
}

async function send(page, sessionId, text) {
  const refusal = await sendTurn(page, sessionId, text)
  if (refusal !== null) {
    throw new Error('Turn refused')
  }
}

async function stream() {
  const userDataDir = join(runDir, 'user-data')
  copyProfile(seedDir, userDataDir)
  const stub = writeClaudeStub(join(runDir, 'stub'), repoRoot)
  const { app, page, close } = await launchCopy({ userDataDir, label: 'stream' })
  try {
    await pointClaudeAtStub(page, stub.command)
    await sleep(15000)
    const incomplete = []
    await closeStartupDialogs(page, incomplete)
    if (incomplete.length) {
      throw new Error(incomplete.join(', '))
    }
    const { sessions } = await createChatBurst(page, 1, 0, 'long-reply 1')
    const session = sessions[0]
    if (!session) {
      throw new Error('Chat was not created')
    }
    // A runtime-created session can exist before the renderer has a tab for it.
    await page.evaluate(({ worktreeId, sessionId }) => {
      const state = window.__store.getState()
      state.setActiveView('terminal')
      state.setActiveWorktree(worktreeId)
      const current = window.__store.getState()
      const tabs = current.unifiedTabsByWorktree[worktreeId] ?? []
      if (!tabs.some((tab) => tab.contentType === 'agent-session' && tab.entityId === sessionId)) {
        current.createUnifiedTab(worktreeId, 'agent-session', {
          id: `structured-agent-session-${sessionId}`,
          entityId: sessionId,
          executionHostId: 'local',
          agentSessionAgent: 'claude',
          label: 'Claude',
          activate: true
        })
      }
      window.__store.getState().setActiveTabType('agent-session', worktreeId)
    }, session)
    if (!(await showChat(page, session, 30000))) {
      throw new Error('Chat did not mount')
    }
    const { sessionId } = session
    const historyTurns = mode === 'smoke' ? 10 : 100
    const durationMs = mode === 'smoke' ? 30000 : 300000
    for (let turn = 1; turn <= historyTurns; turn++) {
      if (turn > 1) {
        await send(page, sessionId, `long-reply ${turn}`)
      }
      await sleep(1000)
      const deadline = Date.now() + 30000
      while (!(await idleLiveChatCount(page, [sessionId])).done) {
        if (Date.now() > deadline) {
          throw new Error('History turn incomplete')
        }
      }
    }
    const before = await capture(app, page, 'history')
    await send(page, sessionId, 'stream-load')
    const samples = []
    const start = Date.now()
    while (Date.now() - start < durationMs) {
      const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize)
      samples.push({ at: Date.now(), heap })
      await sleep(5000)
    }
    return {
      samples,
      historyTurns,
      durationMs,
      resources: [before, await capture(app, page, 'stream-end')],
      attachments: 0,
      incomplete: ['verify delivered stream rate and history count against provider receipts']
    }
  } finally {
    await close()
  }
}

if (scene.startsWith('park')) {
  save(join(dir, 'raw.json'), await parking(dir, launchCopy))
} else {
  const receipt = await buildSyntheticFleetSeed({
    seedDir,
    workDir: join(dir, 'init'),
    corpusDir: join(dir, 'corpus'),
    builtBy: sha,
    launch: (userDataDir) => launchCopy({ userDataDir, label: 'seed' })
  })
  save(join(dir, 'receipt.json'), receipt)
  const args = {
    launchCopy,
    arm: 'new',
    sha,
    buildDir: repoRoot,
    seedDir,
    runDir,
    outDir: dir,
    repoRoot,
    options: { settleMs: 15000, chatSettleMs: 15000, soakHours: 1 }
  }
  const run = { chat: chatMemoryOnce, soak: appMemorySoakOnce, stream }[scene]
  save(join(dir, 'raw.json'), await run(args))
}
