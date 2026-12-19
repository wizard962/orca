import { useMemo } from 'react'
import { isStructuredTab } from '../../../../shared/agent-session/view/structured-agent-session-tab'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { useAppStoreEntry, useAppStoreFields } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { ShownNativeChatSurfaceEntry as Entry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'
import { conversation } from './selection'

export function useSessions(worktreeId: string) {
  const tabs = useAppStoreEntry('unifiedTabsByWorktree', worktreeId)
  const groups = useAppStoreEntry('groupsByWorktree', worktreeId)
  const groupId = useAppStoreEntry('activeGroupIdByWorktree', worktreeId)
  const activeId = groups?.find((group) => group.id === groupId)?.activeTabId ?? undefined
  const owners = useAppStoreFields(
    workspaceOwnerKeys,
    useShallow((state) =>
      (tabs ?? []).map((tab) =>
        isStructuredTab(tab) ? structuredAgentSessionOwnerForTab(state, tab) : null
      )
    )
  )
  const entries = useMemo(() => {
    const sessions = new Map<string, Entry>()
    tabs?.forEach((tab, index) => {
      const owner = owners[index]
      if (
        !owner ||
        !structuredAgentSessionTargetForHost(owner) ||
        !isStructuredTab(tab) ||
        !tab.agentSessionAgent ||
        tab.worktreeId !== worktreeId ||
        !groups?.some((group) => group.id === tab.groupId)
      ) {
        return
      }
      const entry: Entry = {
        tab: { ...tab, agentSessionAgent: tab.agentSessionAgent },
        worktreeId,
        owner,
        groupId: tab.groupId,
        isActive: true,
        isFocusedGroup: true,
        preparingHandoff: false,
        hasSplitGroups: false,
        handoffId: null
      }
      const id = conversation(entry)
      if (!sessions.has(id) || tab.id === activeId) {
        sessions.set(id, entry)
      }
    })
    return [...sessions.values()]
  }, [activeId, groups, owners, tabs, worktreeId])
  return { entries, activeId }
}
