import { expect, it } from 'vitest'
import {
  assignNativeChatSurfaceSlots,
  EMPTY_NATIVE_CHAT_SURFACE_SLOT_STATE,
  type ShownNativeChatSurfaceEntry as Entry
} from '@/components/native-chat/pane/routing/native-chat-surface-slots'
import { conversation, projectSlots, selectSession, vettaTheme } from './selection'

const active: Entry = {
  worktreeId: 'folder',
  owner: 'local',
  groupId: 'g',
  isActive: true,
  isFocusedGroup: true,
  preparingHandoff: false,
  hasSplitGroups: false,
  handoffId: null,
  tab: {
    id: 'a',
    groupId: 'g',
    entityId: 's',
    worktreeId: 'folder',
    contentType: 'agent-session',
    agentSessionAgent: 'codex',
    label: 'A',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 0
  }
}
const other: Entry = { ...active, owner: 'runtime:remote', tab: { ...active.tab, id: 'b' } }

it('keeps a host-qualified selection separate from the IDE group and discards closed targets', () => {
  const entries = [other, active]
  expect(selectSession(entries, null, 'a', conversation(other))).toBe(active)
  expect(selectSession(entries, conversation(other), 'a', null)).toBe(other)
  expect(selectSession([active], conversation(other), undefined, null)).toBe(active)
  expect(selectSession([], null, undefined, null)).toBeNull()
  const ide = assignNativeChatSurfaceSlots(EMPTY_NATIVE_CHAT_SURFACE_SLOT_STATE, [active])
  const projected = assignNativeChatSurfaceSlots(ide, projectSlots([active], other))
  expect(projected.slots.map((slot) => [slot.slotId, slot.entry.isActive])).toEqual([
    ['primary', false],
    ['split-1', true]
  ])
  expect(assignNativeChatSurfaceSlots(projected, [active])).toEqual(ide)
  expect(projectSlots([active], active)).toEqual([active])
})

it('matches registered contributions by base and falls back when disabled or missing', () => {
  const mono = { id: 'plugin:sample/vetta-mono-dark', base: 'dark' } as const
  const paper = { id: 'plugin:sample/vetta-paper-light', base: 'light' } as const
  const classic = { id: 'plugin:sample/vetta-classic-dark', base: 'dark' } as const
  expect(vettaTheme([classic, paper, mono], true)).toBe(mono)
  expect(vettaTheme([paper], true)).toBeNull()
  expect(vettaTheme([paper], false)).toBe(paper)
  expect(vettaTheme([mono], true, { disabledPlugins: ['sample'] })).toBeNull()
  expect(vettaTheme([], true)).toBeNull()
})
