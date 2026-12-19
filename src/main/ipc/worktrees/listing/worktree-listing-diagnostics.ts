import {
  isStartupDiagnosticsEnabled,
  logStartupMilestone
} from '../../../startup/diagnostics/startup-diagnostics'
import { shouldEmitBoundedWarning } from '../bounded-warning-dedupe'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'

export const loggedWorktreeListFailures = new Set<string>()
export const loggedMalformedWorktreeMetaKeys = new Set<string>()

export function warnOnce(keySet: Set<string>, key: string, message: string, error?: unknown): void {
  if (!shouldEmitBoundedWarning(keySet, key)) {
    return
  }
  if (error) {
    console.warn(message, error)
  } else {
    console.warn(message)
  }
}

const SCAN_FAILURE_REASON_MAX_CHARS = 240

/** Keep the summary and WSL service code, omitting trailing raw command output. */
export function describeWorktreeScanFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const summary = message
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 2)
    .join(' ')
  const reason = summary.length > 0 ? summary : 'Worktree scan failed with no diagnostic.'
  return reason.length > SCAN_FAILURE_REASON_MAX_CHARS
    ? `${sliceAtCodeUnitLimit(reason, SCAN_FAILURE_REASON_MAX_CHARS - 1)}…`
    : reason
}

let remainingStartupScans = 16

export function startWorktreeListingTrace() {
  if (remainingStartupScans === 0 || !isStartupDiagnosticsEnabled()) {
    return
  }
  remainingStartupScans--
  const started = performance.now()
  let scanned = started
  let prepared = started
  return {
    scanned(superseded: boolean) {
      scanned = performance.now()
      if (superseded) {
        logStartupMilestone('worktree-scan-superseded', { scanMs: Math.round(scanned - started) })
      }
    },
    prepared() {
      prepared = performance.now()
    },
    classified(rows: number, fresh: boolean) {
      logStartupMilestone('worktree-listing-done', {
        scanMs: Math.round(scanned - started),
        prepareMs: Math.round(prepared - scanned),
        classifyMs: Math.round(performance.now() - prepared),
        rows,
        fresh
      })
    }
  }
}
