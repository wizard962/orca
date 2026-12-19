import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { completedOnboardingProfile } from '../../../../config/scripts/performance/fleet-gate/fleet-gate-synthetic-seed.mjs'
import { buildCounterbalancedSchedule } from '../../../../config/scripts/performance/measurement/counterbalanced-benchmark-schedule.mjs'
import { save } from './scenarios.mjs'

async function measure(page, repo, enabled) {
  const workspace = await page.evaluate(async (path) => {
    const store = window.__store
    const added = await window.api.repos.add({ path, kind: 'git' })
    if (!added.repo) {
      throw new Error('Synthetic repo unavailable')
    }
    await store.getState().fetchRepos({ runtimeEnvironmentId: null })
    await store.getState().fetchWorktrees(added.repo.id, { requireAuthoritative: true })
    const id = store.getState().worktreesByRepo[added.repo.id][0].id
    await store.getState().updateSettings({ terminalHiddenViewParking: false })
    store.getState().setActiveView('terminal')
    store.getState().setActiveWorktree(id)
    return id
  }, repo)
  const tabs = []
  for (let i = 0; i < 16; i++) {
    const tab = await page.evaluate((id) => window.__store.getState().createTab(id).id, workspace)
    tabs.push(tab)
    const pty = await page.waitForFunction(
      (id) => window.__paneManagers?.get(id)?.getActivePane()?.container?.dataset?.ptyId,
      tab,
      { polling: 100, timeout: 30000 }
    )
    await page.evaluate(
      (id) =>
        window.api.pty.write(
          id,
          'awk \'BEGIN{for(i=1;i<=2000;i++)printf "row-%04d padding-padding-padding-padding-padding-padding\\n",i}\'\n'
        ),
      await pty.jsonValue()
    )
    await page.waitForFunction(
      (id) =>
        window.__paneManagers
          .get(id)
          ?.getActivePane()
          ?.serializeAddon?.serialize()
          .includes('row-2000'),
      tab,
      { polling: 100, timeout: 30000 }
    )
  }
  const delay = Number(process.env.ORCA_E2E_TERMINAL_PARKING_DELAY_MS ?? 30000)
  const ids = await page.evaluate(
    (keys) =>
      keys.map((k) => window.__paneManagers?.get(k)?.getActivePane()?.container?.dataset?.ptyId),
    tabs
  )
  if (ids.some((id) => !id)) {
    throw new Error('Not all tabs mounted before output')
  }
  await page.evaluate((ptys) => {
    for (const id of ptys) {
      window.api.pty.write(
        id,
        'i=0; while [ "$i" -lt 60 ]; do i=$((i+1)); echo "tick-$i"; sleep 1; done\n'
      )
    }
  }, ids)
  await page.evaluate(
    (value) => window.__store.getState().updateSettings({ terminalHiddenViewParking: value }),
    enabled
  )
  await sleep(delay + 5000)
  const state = await page.evaluate((keys) => {
    const managers = keys.map((k) => window.__paneManagers.get(k)).filter(Boolean)
    const parked = window.__terminalParkingDebug?.parkedTabIds?.()
    return {
      paneManagerCount: managers.length,
      parked: parked ? keys.filter((k) => parked.includes(k)).length : null,
      attachedWebglContexts: managers
        .flatMap((m) => m.getRenderingDiagnostics())
        .filter((d) => d.hasWebgl).length
    }
  }, tabs)
  const cdp = await page.context().newCDPSession(page)
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  return { ...state, cdpJsHeapUsedMB: usedSize / 1048576, delay, enabled }
}

export async function parking(dir, launchCopy) {
  const order = buildCounterbalancedSchedule(2, 'parkingOff', 'parkingOn')[
    basename(dir).startsWith('A1-') ? 0 : 1
  ]
  const states = {}
  const incomplete = []
  for (const arm of order) {
    const repo = join(dir, arm)
    execFileSync('git', ['init', '-q', repo])
    execFileSync('git', [
      '-C',
      repo,
      'commit',
      '-q',
      '--allow-empty',
      '--no-gpg-sign',
      '-m',
      'init'
    ])
    const userDataDir = join(dir, `${arm}-profile`)
    mkdirSync(userDataDir)
    save(join(userDataDir, 'orca-data.json'), completedOnboardingProfile())
    const copy = await launchCopy({ userDataDir, label: arm })
    try {
      const enabled = arm === 'parkingOn'
      const state = await measure(copy.page, repo, enabled)
      states[arm] = { ...state, resources: await copy.capture(arm) }
      if (state.parked === null || (enabled ? state.parked === 0 : state.parked !== 0)) {
        incomplete.push('unconfirmed parking')
      }
    } finally {
      await copy.close()
    }
  }
  return { order, states, incomplete }
}
