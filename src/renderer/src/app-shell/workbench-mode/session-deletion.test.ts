import { expect, it } from 'vitest'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { remainingDeletedChatTabs, sessionDeleteTarget } from './session-deletion'
import type { ShownNativeChatSurfaceEntry as Entry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'

const tab = makeStructuredChatTab({
  id: 'first',
  entityId: 'chat',
  worktreeId: 'folder',
  executionHostId: 'runtime:remote'
})
const entry: Entry = {
  tab: { ...tab, contentType: 'agent-session', agentSessionAgent: 'codex' },
  owner: 'runtime:remote',
  worktreeId: 'folder',
  groupId: 'g',
  isActive: true,
  isFocusedGroup: true,
  preparingHandoff: false,
  hasSplitGroups: true,
  handoffId: null
}

it('retires only surviving views of the deleted host conversation after an asynchronous confirmation', () => {
  expect(sessionDeleteTarget(entry)).toEqual({ hostId: 'runtime:remote', sessionId: 'chat' })
  expect(sessionDeleteTarget({ ...entry, worktreeId: 'person:folder:bot:other' })).toBeNull()
  expect(sessionDeleteTarget({ ...entry, owner: 'unknown' })).toBeNull()
  expect(
    remainingDeletedChatTabs(
      {
        unifiedTabsByWorktree: {
          folder: [
            { ...tab, entityId: 'replacement' },
            { ...tab, id: 'other-host', executionHostId: 'local' },
            { ...tab, id: 'terminal', contentType: 'terminal' },
            { ...tab, id: 'split' }
          ]
        }
      },
      entry
    )
  ).toEqual(['split'])
})
