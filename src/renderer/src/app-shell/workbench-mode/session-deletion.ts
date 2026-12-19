import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isStructuredTab } from '../../../../shared/agent-session/view/structured-agent-session-tab'
import type { ShownNativeChatSurfaceEntry as Entry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'
import { isOwnWorkspaceKey } from '@/lib/workspace/ownership/own-workspace-entries'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import type { AppState } from '@/store/types'
import { findTabAndWorktree } from '@/store/slices/tabs/tab-group-state'

export function sessionDeleteTarget(entry: Entry) {
  const host = parseRoutableExecutionHostId(entry.owner)
  if (!host || host.kind === 'ssh' || !isOwnWorkspaceKey(entry.worktreeId)) {
    return null
  }
  return { hostId: host.id, sessionId: entry.tab.entityId }
}

// A host frame may already have closed the tab or replaced it while confirmation was open.
export function remainingDeletedChatTabs(
  state: WorktreeRuntimeOwnerState & Pick<AppState, 'unifiedTabsByWorktree'>,
  entry: Entry
): string[] {
  const target = sessionDeleteTarget(entry)
  if (!target) {
    return []
  }
  const tabs = state.unifiedTabsByWorktree
  return (tabs[entry.worktreeId] ?? [])
    .filter(
      (tab) =>
        isStructuredTab(tab) &&
        tab.entityId === target.sessionId &&
        structuredAgentSessionOwnerForTab(state, tab) === target.hostId &&
        findTabAndWorktree(tabs, tab.id)?.tab === tab
    )
    .map((tab) => tab.id)
}
