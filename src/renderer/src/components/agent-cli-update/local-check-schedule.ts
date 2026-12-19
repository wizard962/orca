import {
  isWindowVisible,
  windowPollSlowdown
} from '@/lib/window-activity/window-visibility-interval'

const HOUR = 60 * 60_000
const STARTUP_DELAY = 15_000

export function scheduleLocalCliChecks(run: () => void): () => void {
  const startup = Date.now() + STARTUP_DELAY
  let lastRun: number | undefined
  let timer: number | undefined
  let disposed = false
  let battery: { charging: boolean } | undefined
  // Paired browsers and some desktop platforms don't expose power state.
  const power = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean }> }
  void power
    .getBattery?.()
    .then((state) => {
      battery = state
    })
    .catch(() => {})

  function arm(delay: number, callback: () => void) {
    window.clearTimeout(timer)
    timer = window.setTimeout(callback, delay)
  }

  function fire() {
    if (disposed || !isWindowVisible()) {
      return
    }
    lastRun = Date.now()
    run()
    reconcile()
  }

  function deadline() {
    if (lastRun === undefined) {
      return startup
    }
    return lastRun + HOUR * Math.max(windowPollSlowdown(), battery?.charging === false ? 2 : 1)
  }

  function reconcile() {
    window.clearTimeout(timer)
    if (disposed || !isWindowVisible()) {
      return
    }
    const due = deadline()
    const remaining = due - Date.now()
    if (remaining > 0) {
      arm(remaining, () => {
        if (Date.now() > due + 1000 || Date.now() < deadline()) {
          reconcile()
        } else {
          fire()
        }
      })
    } else {
      // A timer can expire before the resume event. Leave the first input a quiet window.
      arm(1500 + Math.random() * 1500, fire)
    }
  }

  document.addEventListener('visibilitychange', reconcile)
  window.addEventListener('focus', reconcile)
  const unsubscribe = window.api?.ui?.onSystemResumed?.(reconcile)
  reconcile()
  return () => {
    disposed = true
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', reconcile)
    window.removeEventListener('focus', reconcile)
    unsubscribe?.()
  }
}
