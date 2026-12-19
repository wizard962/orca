import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginWorkerHandle } from './parent-process/plugin-host-process-types'
import { PluginWorkerManager } from './plugin-worker-manager'
import type { PluginWorkerFactory } from './worker-supervision/plugin-worker-startup'

const spec = {
  pluginKey: 'samples.demo',
  rootDir: '/plugins/samples.demo',
  mainEntry: 'worker.js',
  grantedCapabilities: []
}

const handle: PluginWorkerHandle = {
  commands: [],
  invokeCommand: async () => undefined,
  deliverEvent: () => undefined,
  requestFromPanel: async () => undefined,
  runHook: async () => undefined,
  notifyDataChanged: () => undefined,
  lastActivityAt: () => 0,
  inFlightCount: () => 0,
  dispose: async () => undefined,
  kill: () => undefined,
  onExit: () => undefined
}

describe('PluginWorkerManager.ensureActive', () => {
  it('starts a fresh activation instead of joining one that is being cancelled', async () => {
    let releaseCancelled!: () => void
    const cancelledSettles = new Promise<void>((resolve) => (releaseCancelled = resolve))
    let starts = 0
    const workerFactory = vi.fn<PluginWorkerFactory>(async (options) => {
      if (++starts > 1) {
        return handle
      }
      await new Promise<void>((resolve) =>
        options.signal.addEventListener('abort', () => resolve(), { once: true })
      )
      await cancelledSettles
      throw new Error('aborted')
    })
    const manager = new PluginWorkerManager({
      entryPath: '',
      workerFactory,
      executeHostCall: vi.fn(),
      log: () => () => undefined,
      onWorkerStateChange: () => undefined
    })

    const first = manager.ensureActive(spec)
    const firstSettled = first.catch(() => undefined)
    await vi.waitFor(() => expect(workerFactory).toHaveBeenCalledTimes(1))
    const stopped = manager.deactivate(spec.pluginKey)
    const second = manager.ensureActive(spec)
    releaseCancelled()
    await Promise.all([stopped, firstSettled])

    await expect(first).rejects.toThrow('plugin worker activation was cancelled')
    await expect(second).resolves.toBe(handle)
    await manager.disposeAll()
  })
})

function idleManager(workerFactory: PluginWorkerFactory) {
  return new PluginWorkerManager({
    entryPath: '',
    workerFactory,
    executeHostCall: vi.fn(),
    log: () => () => undefined,
    onWorkerStateChange: () => undefined
  })
}

describe('worker idle supervision', () => {
  const now = 1_700_000_000_000
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('only shortens the window for opted-in command workers and excludes sleep and active calls', async () => {
    let busy = 1
    const manager = idleManager(async ({ pluginId }) => ({
      ...handle,
      idleRestartable: pluginId !== 'default',
      inFlightCount: () => (pluginId === 'busy' ? busy : 0)
    }))
    for (const pluginKey of ['default', 'command', 'panel', 'resident', 'busy']) {
      await manager.ensureActive({
        ...spec,
        pluginKey,
        commandOnly: pluginKey !== 'panel',
        ...(pluginKey === 'resident'
          ? { keepWarm: true as const, residentReasons: ['hooks' as const] }
          : {})
      })
    }
    const wake = now + 600_000
    manager.reapIdle(wake)
    manager.reapIdle(wake + 120_000)
    expect(manager.diagnostics('command', wake + 120_000)?.idleMs).toBe(120_000)
    manager.reapIdle(wake + 121_000)
    expect(manager.runningHandle('command')).toBeNull()
    for (const key of ['default', 'panel', 'busy', 'resident']) {
      expect(manager.runningHandle(key)).toBeTruthy()
    }
    busy = 0
    manager.reapIdle(wake + 220_000)
    manager.reapIdle(wake + 301_000)
    for (const key of ['default', 'panel', 'busy']) {
      expect(manager.runningHandle(key)).toBeNull()
    }
    expect(manager.diagnostics('resident')).toMatchObject({
      running: true,
      residentReasons: ['hooks'],
      idleReapMs: null
    })
    await manager.disposeAll()
  })

  it('joins requests behind idle shutdown and starts exactly one replacement', async () => {
    const stop = Promise.withResolvers<void>()
    let starts = 0
    const manager = idleManager(async () =>
      ++starts === 1 ? { ...handle, idleRestartable: true, dispose: () => stop.promise } : handle
    )
    const command = { ...spec, commandOnly: true }
    await manager.ensureActive(command)
    manager.reapIdle(now + 60_000)
    manager.reapIdle(now + 121_000)
    const first = manager.ensureActive(command)
    const second = manager.ensureActive(command)
    await Promise.resolve()
    expect(starts).toBe(1)
    expect(manager.diagnostics(spec.pluginKey)).toMatchObject({ stopping: true, idleReaps: 1 })
    stop.resolve()
    expect(await Promise.all([first, second])).toEqual([handle, handle])
    expect(manager.diagnostics(spec.pluginKey)).toMatchObject({
      starts: 2,
      idleReaps: 1,
      running: true
    })
    await manager.disposeAll()
  })

  it('cannot restart after approval is revoked while waiting for idle shutdown', async () => {
    const stop = Promise.withResolvers<void>()
    let approved = true
    const manager = idleManager(async () => ({
      ...handle,
      idleRestartable: true,
      dispose: () => stop.promise
    }))
    const command = { ...spec, commandOnly: true }
    await manager.ensureActive(command)
    manager.reapIdle(now + 60_000)
    manager.reapIdle(now + 121_000)
    const next = manager.ensureActive(command, {
      assertApproved: () => {
        if (!approved) {
          throw new Error('revoked')
        }
      }
    })
    approved = false
    stop.resolve()
    await expect(next).rejects.toThrow('revoked')
    expect(manager.runningHandle(spec.pluginKey)).toBeNull()
    expect(manager.runState(spec.pluginKey)).toBe('inactive')
    await manager.disposeAll()
  })
})
