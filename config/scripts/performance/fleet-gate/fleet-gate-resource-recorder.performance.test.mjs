import { it, expect, vi } from 'vitest'
import { createRecorder } from './fleet-gate-resource-recorder.mjs'

const values = {
  rss: 12,
  heapUsed: 3,
  external: 1,
  cpuUs: 9,
  watchers: 4,
  lagMs: 0,
  gitSpawns: 0,
  token: 'secret'
}

it('admits one read, drops overlap, retries after failure and releases the bounded buffer', async () => {
  let calls = 0
  const gate = Promise.withResolvers()
  const recorder = createRecorder(async () => {
    calls++
    if (calls === 1) {
      await gate.promise
    }
    return { ...values, rss: calls }
  }, 2)
  const first = recorder.sample()
  await Promise.all([recorder.sample(), recorder.sample()])
  expect(calls).toBe(1)
  gate.reject(new Error('secret'))
  await first
  for (let i = 0; i < 3; i++) {
    await recorder.sample()
  }
  const result = recorder.snapshot()
  expect(result.samples.map((row) => row.rss)).toEqual([3, 4])
  expect(result).toMatchObject({ dropped: 3, overwritten: 1 })
  expect(JSON.stringify(result)).not.toContain('secret')
  recorder.close()
  await recorder.sample()
  expect(recorder.snapshot().samples).toEqual([])
  expect(calls).toBe(4)
})

it('aborts a timed-out read and releases the slot only when the read settles', async () => {
  vi.useFakeTimers()
  try {
    let calls = 0
    const recorder = createRecorder(async (signal) => {
      if (++calls === 1) {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      }
      return values
    })
    const pending = recorder.sample()
    await vi.advanceTimersByTimeAsync(4000)
    await pending
    await recorder.sample()
    expect(recorder.snapshot()).toMatchObject({ dropped: 1, samples: [{ rss: 12 }] })
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('cancels an active read on close without retaining its late result', async () => {
  let aborted = false
  const recorder = createRecorder(async (signal) => {
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    aborted = signal.aborted
    return values
  })
  const pending = recorder.sample()
  recorder.close()
  await pending
  expect(aborted).toBe(true)
  expect(recorder.snapshot().samples).toEqual([])
})
