import { expect, it } from 'vitest'
import { createModeMachine } from './mode'

it('serializes toggles and restores only the original return point', async () => {
  const phases: string[] = []
  const machine = createModeMachine(
    () => {
      phases.push('capture')
      return () => phases.push('restore')
    },
    async () => {}
  )
  machine.subscribe(() => phases.push(machine.read()))
  await Promise.all([machine.request(true), machine.request(true)])
  await Promise.all([machine.request(false), machine.request(false)])
  expect(phases).toEqual(['entering', 'capture', 'vetta', 'leaving', 'restore', 'orca'])
})

it('ignores a late entry after cancellation and a fresh request', async () => {
  const resolves: (() => void)[] = []
  const machine = createModeMachine(
    () => () => {},
    () => new Promise((resolve) => resolves.push(resolve))
  )
  const first = machine.request(true)
  const cancel = machine.request(false)
  resolves[1]!()
  await cancel
  const current = machine.request(true)
  resolves[0]!()
  await first
  expect(machine.read()).toBe('entering')
  resolves[2]!()
  await current
  expect(machine.read()).toBe('vetta')
})

it('rolls back a failed capture or restoration to an operable IDE', async () => {
  let fail = true
  const machine = createModeMachine(
    () => {
      if (fail) {
        throw new Error('unavailable')
      }
      return () => {
        throw new Error('closed')
      }
    },
    async () => {}
  )
  await machine.request(true)
  expect(machine.read()).toBe('orca')
  fail = false
  await machine.request(true)
  expect(machine.read()).toBe('vetta')
  await machine.request(false)
  expect(machine.read()).toBe('orca')
})
