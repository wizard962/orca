import type { StartedPluginWorker } from './plugin-worker-startup'
import type { PluginWorkerIdleClock } from './plugin-worker-idle-clock'

export class PluginWorkerActivity {
  readonly stoppingWorkers = new Map<string, Promise<void>>()
  readonly history = new Map<
    string,
    { starts: number; idleReaps: number; startupMs: number; firstCommandMs?: number }
  >()

  snapshot(
    pluginKey: string,
    worker: StartedPluginWorker | undefined,
    clock: PluginWorkerIdleClock,
    now: number
  ) {
    const history = this.history.get(pluginKey)
    if (!history) {
      return null
    }
    return {
      ...history,
      firstCommandMs: worker ? worker.handle.getFirstCommandMs?.() : history.firstCommandMs,
      running: !!worker,
      stopping: this.stoppingWorkers.has(pluginKey),
      residentReasons: worker?.spec.residentReasons ?? [],
      inFlight: worker?.handle.inFlightCount() ?? 0,
      idleMs: worker ? clock.idleMs(worker, now) : null,
      idleReapMs: worker && !worker.spec.keepWarm ? clock.threshold(worker) : null
    }
  }

  started(pluginKey: string, startupMs: number): void {
    const prior = this.history.get(pluginKey)
    this.history.set(pluginKey, {
      starts: (prior?.starts ?? 0) + 1,
      idleReaps: prior?.idleReaps ?? 0,
      startupMs
    })
  }

  stopIdle(record: StartedPluginWorker, onStopped: () => void): void {
    const { pluginKey } = record.spec
    const history = this.history.get(pluginKey)
    if (history) {
      history.idleReaps++
      history.firstCommandMs = record.handle.getFirstCommandMs?.()
    }
    const stopping = record.handle
      .dispose()
      .catch(() => undefined)
      .finally(() => record.lease.release())
    this.stoppingWorkers.set(pluginKey, stopping)
    void stopping.then(() => {
      this.stoppingWorkers.delete(pluginKey)
      onStopped()
    })
  }
}
