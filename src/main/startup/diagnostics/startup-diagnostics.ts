import { writeFile, writeSync } from 'node:fs'
import { promisify } from 'node:util'

export const STARTUP_DIAGNOSTICS_ENV = 'ORCA_STARTUP_DIAGNOSTICS'

export type StartupDiagnosticSink = (fd: number, text: string) => unknown

export function writeStartupDiagnosticLine(
  message: string,
  write: StartupDiagnosticSink = writeSync
): void {
  try {
    write(2, message.endsWith('\n') ? message : `${message}\n`)
  } catch {
    console.error(message)
  }
}

export function isStartupDiagnosticsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[STARTUP_DIAGNOSTICS_ENV] === '1'
}

function startupMessage(event: string, details: Record<string, unknown>): string {
  const detailText = Object.entries(details)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(' ')
  return `[startup] ${event}${detailText ? ` ${detailText}` : ''}`
}

export function logStartupDiagnostic(
  event: string,
  details: Record<string, unknown> = {},
  write?: StartupDiagnosticSink
): void {
  writeStartupDiagnosticLine(startupMessage(event, details), write)
}

// Serialize milestones without blocking main. Preflight errors still write before an immediate exit.
const writeAsync = promisify(writeFile)
let pending = Promise.resolve()

// Use in-process elapsed milliseconds; stderr-arrival timestamps include pipe buffering jitter.
export function logStartupMilestone(
  event: string,
  details: Record<string, unknown> | (() => Record<string, unknown>) = {}
): void {
  if (isStartupDiagnosticsEnabled()) {
    const t = Math.round(performance.now())
    const message = startupMessage(event, {
      t,
      ...(typeof details === 'function' ? details() : details)
    })
    pending = pending.then(() => writeAsync(2, `${message}\n`)).catch(() => console.error(message))
  }
}
