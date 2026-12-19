import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpathSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stopCopyDaemons } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-copies.mjs'
import { writePersistedStateFixture } from '../startup-bench-state-fixture.mjs'

import { withDaemon } from './warm.mjs'
const bench = resolve(import.meta.dirname, '..')
const perf = resolve(bench, '../../../config/scripts/performance')
export const bounds = { x: 40, y: 40, width: 1200, height: 800 }
export const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
export const save = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
export const scenes = [
  'empty-cold',
  'empty-warm',
  'restore-cold',
  'restore-warm',
  'daemon',
  'idle',
  'jank',
  'resource',
  'reveal',
  'chat',
  'soak',
  'stream',
  'park',
  'park-fast'
]

function seed(dir, restore) {
  mkdirSync(dir)
  const data = join(dir, 'orca-data.json')
  const stateProfile = restore ? 'restored-local-tabs' : 'none'
  const sessionTabs = restore ? 200 : 0
  if (restore) {
    writePersistedStateFixture(dir, { stateProfile, sessionTabs, githubRepos: 0 })
  }
  const state = restore ? read(data) : {}
  state.ui = { ...state.ui, windowBounds: bounds }
  const windows = [{ windowKey: 'main', kind: 'main', bounds, display: null }]
  if (restore) {
    state.onboarding = { flowVersion: 2, closedAt: 1, outcome: 'completed', lastCompletedStep: 3 }
    const session = state.workspaceSession
    const secondPath = join(dir, 'second')
    execFileSync('git', ['init', '-q', secondPath])
    state.repos.push({
      ...state.repos[0],
      id: 'second',
      displayName: 'Second',
      path: realpathSync(secondPath)
    })
    const second = `second::${realpathSync(secondPath)}`
    const extra = session.tabsByWorktree[session.activeWorktreeId].splice(100)
    session.tabsByWorktree[second] = extra.map((tab, sortOrder) => ({
      ...tab,
      worktreeId: second,
      sortOrder
    }))
    session.activeTabIdByWorktree[second] = extra[0].id
    session.activeWorktreeIdsOnShutdown.push(second)
    session.defaultTerminalTabsAppliedByWorktreeId[second] = true
    const activeWorkspace = { hostId: 'local', workspaceKey: `worktree:${second}` }
    windows.push({
      windowKey: 'p0-second',
      kind: 'workspace',
      payload: {
        v: 1,
        claims: [{ kind: 'workspace', ...activeWorkspace }],
        view: { activeWorkspace, activeRepoId: 'second' }
      },
      bounds,
      display: null
    })
  }
  save(data, state)
  save(join(dir, 'window-list.json'), { version: 1, windows })
  save(join(dir, 'bench-fixture-manifest.json'), { files: 0, stateProfile, sessionTabs })
  return ['--files', '0', '--state-profile', stateProfile, '--session-tabs', String(sessionTabs)]
}

export function isolated(dir) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      [
        'PATH',
        'Path',
        'LANG',
        'LC_ALL',
        'SystemRoot',
        'SystemDrive',
        'ComSpec',
        'PATHEXT',
        'DISPLAY',
        'XAUTHORITY',
        'WAYLAND_DISPLAY',
        'XDG_RUNTIME_DIR'
      ].includes(key)
    )
  )
  return {
    ...env,
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_E2E_HEADLESS: '1',
    ORCA_DISABLE_MACOS_LOGIN_SHELL: '1',
    GIT_AUTHOR_NAME: 'Bench',
    GIT_COMMITTER_NAME: 'Bench',
    GIT_AUTHOR_EMAIL: 'bench@example.invalid',
    GIT_COMMITTER_EMAIL: 'bench@example.invalid'
  }
}

export async function sample(scene, dir, smoke) {
  const fixture = join(dir, 'p')
  const label = `p0-${randomUUID()}`
  const report = join(dir, 'raw.json')
  const env = isolated(dir)
  if (scene === 'park-fast') {
    env.ORCA_E2E_TERMINAL_PARKING_DELAY_MS = '1500'
  }
  function run(script, args) {
    execFileSync(process.execPath, [script, ...args], { env, stdio: 'inherit' })
  }
  function labeled(name, args) {
    run(join(bench, `${name}-bench.mjs`), ['--label', label, ...args])
    const results = join(bench, 'results')
    const files = readdirSync(results)
      .filter((file) => file.includes(label) && file.endsWith('.json'))
      .sort()
    const raw = read(join(results, files.at(-1)))
    save(report, raw)
    if (raw.iterations?.some((i) => i.outcome !== 'ok') || raw.outcome === 'early-exit') {
      throw new Error('Incomplete launch')
    }
    return raw
  }
  if (scene === 'idle') {
    run(join(perf, 'idle-cpu/run-idle-cpu-benchmark.mjs'), [
      '--skip-build',
      '--worktrees',
      '4',
      '--warmup-ms',
      smoke ? '2000' : '20000',
      '--sample-ms',
      smoke ? '10000' : '120000',
      '--interval-ms',
      '1000',
      '--output',
      report
    ])
    return read(report)
  }
  if (scene === 'daemon') {
    const userData = join(dir, 'orca-daemon-bench', 'userdata')
    mkdirSync(userData, { recursive: true })
    save(join(userData, 'orca-data.json'), { ui: { windowBounds: bounds } })
    return labeled('daemon-coldstart', ['--iterations', '1', '--linger-ms', '15000'])
  }
  if (scene === 'resource' || scene === 'reveal') {
    run(join(bench, `terminal-cold-park-${scene}-bench.mjs`), [
      `--label=${label}`,
      '--scrollback-lines=2000',
      scene === 'resource' ? '--worktrees=16' : '--cycles=100',
      `--report=${report}`
    ])
    return read(report)
  }
  if (['chat', 'soak', 'stream', 'park', 'park-fast'].includes(scene)) {
    run(join(import.meta.dirname, 'fleet.mjs'), [scene, dir])
    return read(report)
  }
  try {
    if (scene === 'jank') {
      return labeled('main-thread-jank', [
        '--fixture-dir',
        fixture,
        '--headless',
        '--no-log-stream',
        '--duration-s',
        '60',
        '--warmup-s',
        '20'
      ])
    }
    const restore = scene.startsWith('restore')
    const args = [
      '--iterations',
      '1',
      '--fixture-dir',
      fixture,
      '--linger-ms',
      '3000',
      '--timeout-ms',
      '60000',
      ...seed(fixture, restore)
    ]
    const launch = () => labeled('startup-time', args)
    if (scene.endsWith('cold')) {
      return launch()
    }
    return await withDaemon(fixture, env, launch)
  } finally {
    await stopCopyDaemons(fixture)
  }
}
