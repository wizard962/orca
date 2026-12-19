import { PLUGIN_WORKER_REAP_INTERVAL_MS } from '../../../../shared/plugins/workers/plugin-host-protocol'

type ReapableWorker = {
  spec: { keepWarm?: true; commandOnly?: boolean }
  lastAcquiredAt: number
  handle: { readonly idleRestartable?: boolean; inFlightCount(): number; lastActivityAt(): number }
}

/** Tracks reaper sweeps so time the machine spent asleep never counts as worker idleness. */
export class PluginWorkerIdleClock {
  private lastSweepAt: number | null = null
  private windowStartAt = Number.NEGATIVE_INFINITY

  constructor(private readonly idleReapMs: number) {}

  /** Starts the clock at `now` when no sweep has run, so a sleep before the first sweep is still seen. */
  watchFrom(now: number): void {
    this.lastSweepAt ??= now
  }

  idleMs(worker: ReapableWorker, now: number): number {
    if (worker.handle.inFlightCount() > 0) {
      return 0
    }
    return Math.max(
      0,
      now - Math.max(worker.lastAcquiredAt, worker.handle.lastActivityAt(), this.windowStartAt)
    )
  }

  threshold(worker: ReapableWorker): number {
    return worker.spec.commandOnly && worker.handle.idleRestartable
      ? Math.min(this.idleReapMs, 2 * PLUGIN_WORKER_REAP_INTERVAL_MS)
      : this.idleReapMs
  }

  /** Records a sweep at `now` and returns the workers idle for a full reap window. */
  *idleWorkers<T extends ReapableWorker>(
    workers: ReadonlyMap<string, T>,
    now: number
  ): Generator<[string, T]> {
    // Why: a sweep gap well past the interval means the machine slept, and
    // worker timers slept with it, so that wall-clock time isn't idleness.
    if (this.lastSweepAt !== null && now - this.lastSweepAt > 2 * PLUGIN_WORKER_REAP_INTERVAL_MS) {
      this.windowStartAt = now
    }
    this.lastSweepAt = now
    for (const [key, worker] of workers) {
      if (
        !worker.spec.keepWarm &&
        worker.handle.inFlightCount() === 0 &&
        this.idleMs(worker, now) > this.threshold(worker)
      ) {
        yield [key, worker]
      }
    }
  }
}
