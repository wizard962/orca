import { expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { registerLazyIpcHandleGroup, type IpcHandleListener } from './lazy-ipc-handle-group'

vi.mock('electron', () => ({ ipcMain: {} }))

it('reads the cold snapshot without loading and queues later reads behind the first write', async () => {
  const handlers = new Map<string, IpcHandleListener>()
  let value = 0
  let loads = 0
  const read = () => value
  registerLazyIpcHandleGroup(
    ['read', 'write'],
    async (ipc) => {
      loads++
      ipc.handle('write', () => ++value)
      ipc.handle('read', read)
    },
    { handle: (channel, listener) => handlers.set(channel, listener) },
    { channel: 'read', listener: read }
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers consume no event fields.
  const event = {} as IpcMainInvokeEvent
  expect(handlers.get('read')!(event)).toBe(0)
  expect(loads).toBe(0)
  const writing = handlers.get('write')!(event)
  const reading = handlers.get('read')!(event)
  expect(await Promise.all([writing, reading])).toEqual([1, 1])
  expect(loads).toBe(1)
})
