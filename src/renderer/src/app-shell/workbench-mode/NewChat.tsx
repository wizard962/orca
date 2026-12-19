import { useRef, useState, useLayoutEffect } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { isVettaActive } from './mode'

async function launchChat(
  worktreeId: string,
  owner: ReturnType<typeof resolveStructuredAgentSessionOwner>,
  current: () => boolean,
  unavailable: () => void,
  onCreate: () => void
) {
  try {
    const [{ resolveTerminalAgentTabShortcut }, { launchAgentInNewTabWithOutcome }] =
      await Promise.all([
        import('@/components/terminal/keyboard-shortcuts/terminal-agent-tab-shortcut'),
        import('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab')
      ])
    if (!current()) {
      return
    }
    const route = resolveTerminalAgentTabShortcut({
      activeWorktreeId: worktreeId,
      keybindings: useAppStore.getState().keybindings,
      matchShortcut: (id) => id === 'tab.newAgent'
    })
    const agent = route.agent ?? (await route.pendingAgent)
    if (!current()) {
      return
    }
    if (!agent || !owner) {
      unavailable()
      return
    }
    launchAgentInNewTabWithOutcome({
      requestId: createNonSecureContextUuid(),
      agent,
      worktreeId,
      requestedSurface: 'chat',
      workspaceExecutionHostId: owner,
      beforeSurfaceOpen: (surface) => {
        if (!current()) {
          return false
        }
        if (surface.kind === 'local-terminal') {
          unavailable()
          return false
        }
        onCreate()
        return true
      },
      onStructuredHostDeclined: () => {
        if (current()) {
          unavailable()
        }
        return { opened: false }
      }
    })
  } catch {
    if (current()) {
      unavailable()
    }
  }
}

export function NewChat({ worktreeId, onCreate }: { worktreeId: string; onCreate: () => void }) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const token = useRef(0)
  useLayoutEffect(
    () => () => {
      token.current++
    },
    []
  )
  const launch = async () => {
    const request = ++token.current
    const owner = resolveStructuredAgentSessionOwner(useAppStore.getState(), worktreeId)
    const current = () =>
      request === token.current &&
      isVettaActive() &&
      useAppStore.getState().activeWorktreeId === worktreeId &&
      owner === resolveStructuredAgentSessionOwner(useAppStore.getState(), worktreeId)
    const unavailable = () =>
      toast.error(t('workbench.unavailable', 'No chat agent is available for this workspace.'))
    setBusy(true)
    await launchChat(worktreeId, owner, current, unavailable, onCreate)
    if (request === token.current) {
      setBusy(false)
    }
  }
  return (
    <Button
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      disabled={busy}
      onClick={() => void launch()}
    >
      <MessageSquarePlus />
      {t('workbench.newChat', 'New chat')}
    </Button>
  )
}
