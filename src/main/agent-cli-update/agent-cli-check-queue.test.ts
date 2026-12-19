import { expect, it, vi } from 'vitest'
import { checkEnvironmentKey, queueAgentCheck } from './agent-cli-check-queue'

it('shares a delayed read only on the same host and environment, and promotes foreground work', async () => {
  vi.useFakeTimers()
  try {
    const host = {}
    const key = checkEnvironmentKey({}, false)
    const starts: string[] = []
    const read = (name: string) => async () => {
      starts.push(name)
      return null
    }
    const scheduled = queueAgentCheck('codex', host, key, 100, read('scheduled'))
    const other = queueAgentCheck('codex', {}, key, 100, read('other'))
    const refresh = queueAgentCheck(
      'codex',
      host,
      checkEnvironmentKey({}, true),
      100,
      read('refresh')
    )
    const changed = queueAgentCheck(
      'codex',
      host,
      checkEnvironmentKey({ nativeChatInheritShellEnvironment: true }, false),
      100,
      read('changed')
    )
    expect(queueAgentCheck('codex', host, key, 100, read('duplicate'))).toBe(scheduled)
    expect(starts).toEqual([])
    expect(queueAgentCheck('codex', host, key, 0, read('manual'))).toBe(scheduled)
    expect(starts).toEqual(['scheduled'])
    await vi.advanceTimersByTimeAsync(100)
    await Promise.all([scheduled, other, refresh, changed])
    expect(starts).toEqual(['scheduled', 'other', 'refresh', 'changed'])
  } finally {
    vi.useRealTimers()
  }
})

it('drops a rejected flight before the next request', async () => {
  const read = () => queueAgentCheck('claude', undefined, 'key', 0, async () => null)
  const failed = queueAgentCheck('claude', undefined, 'key', 0, async () => {
    throw new Error('timeout')
  })
  expect(read()).toBe(failed)
  await expect(failed).rejects.toThrow('timeout')
  await expect(read()).resolves.toBeNull()
})
