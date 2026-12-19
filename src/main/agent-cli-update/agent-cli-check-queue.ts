import { createHash } from 'node:crypto'
import type { AgentCliUpdateAgent } from '../../shared/agent-launch/installation/agent-cli-update'
import type { AgentCliCheck } from './agent-cli-channel-lag'
import type { AgentCliUpdateSettings } from './agent-cli-own-install'

type Pending = {
  host?: object
  key: string
  start: () => void
  result: Promise<AgentCliCheck>
}
const pending = new Map<AgentCliUpdateAgent, Set<Pending>>()
const trace = process.env.ORCA_TRACE_AGENT_CLI_CHECKS === '1'

export function invalidateQueuedChecks(agent?: AgentCliUpdateAgent) {
  if (agent) {
    pending.delete(agent)
  } else {
    pending.clear()
  }
}

export function checkEnvironmentKey(settings: AgentCliUpdateSettings, refresh: boolean) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        refresh,
        settings.agentCmdOverrides,
        settings.agentDefaultEnv,
        settings.agentLaunchChoices,
        settings.nativeChatInheritShellEnvironment,
        settings.nativeChatShellEnvironmentVariables,
        settings.httpProxyUrl,
        settings.httpProxyBypassRules,
        process.env.PATH,
        process.env.Path
      ])
    )
    .digest('hex')
}

export function queueAgentCheck(
  agent: AgentCliUpdateAgent,
  host: object | undefined,
  key: string,
  delay: number,
  read: () => Promise<AgentCliCheck>
): Promise<AgentCliCheck> {
  const group = pending.get(agent) ?? new Set<Pending>()
  const existing = [...group].find((item) => item.host === host && item.key === key)
  if (existing) {
    if (trace) {
      console.debug('[agent-cli-update] joined', agent, { delay })
    }
    if (!delay) {
      existing.start()
    }
    return existing.result
  }
  const queuedAt = Date.now()
  let timer: NodeJS.Timeout | undefined
  let started = false
  const { promise, resolve } = Promise.withResolvers<AgentCliCheck>()
  const entry: Pending = {
    host,
    key,
    start() {
      if (started) {
        return
      }
      started = true
      clearTimeout(timer)
      const at = Date.now()
      resolve(
        read().finally(() => {
          group.delete(entry)
          if (!group.size && pending.get(agent) === group) {
            pending.delete(agent)
          }
          if (trace) {
            console.debug('[agent-cli-update] probe', agent, {
              queuedMs: at - queuedAt,
              elapsedMs: Date.now() - at
            })
          }
        })
      )
    },
    result: promise
  }
  group.add(entry)
  pending.set(agent, group)
  if (delay) {
    timer = setTimeout(entry.start, delay)
  } else {
    entry.start()
  }
  return entry.result
}
