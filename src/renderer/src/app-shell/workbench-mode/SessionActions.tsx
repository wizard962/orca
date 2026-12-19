import { useState } from 'react'
import { Ellipsis, Trash2 } from 'lucide-react'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import type { ShownNativeChatSurfaceEntry as Entry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import {
  type OrcaChatDeleteTarget,
  orcaChatGroupDeleteReason,
  useDeleteOrcaChat,
  useOrcaChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { remainingDeletedChatTabs, sessionDeleteTarget } from './session-deletion'

export function SessionActions({ entry }: { entry: Entry }) {
  const target = sessionDeleteTarget(entry)
  if (!target) {
    return null
  }
  return <ChatMenu entry={entry} target={target} />
}

function ChatMenu({ entry, target }: { entry: Entry; target: OrcaChatDeleteTarget }) {
  const t = useTranslate()
  const deleteChat = useDeleteOrcaChat()
  const hostReason = useOrcaChatDeleteHostReason(target.hostId)
  const reason = isBotGroupMemberSession(target.sessionId)
    ? orcaChatGroupDeleteReason(t)
    : hostReason
  const label = t('bots.chats.delete', 'Delete chat')
  const [busy, setBusy] = useState(false)

  async function remove() {
    if (busy || reason) {
      return
    }
    setBusy(true)
    await deleteChat(target)
      .then((deleted) => {
        if (deleted) {
          for (const id of remainingDeletedChatTabs(useAppStore.getState(), entry)) {
            appStoreActions.closeUnifiedTab(id)
          }
        }
      })
      .finally(() => setBusy(false))
  }

  return (
    <DropdownMenu modal={false}>
      <span className="mr-1 shrink-0 opacity-0 group-data-[current=true]/session:opacity-100 group-hover/session:opacity-100 group-focus-within/session:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost-on-accent"
            size="icon-xs"
            disabled={busy}
            aria-label={t('bots.chats.actions', 'Chat actions')}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="end">
        <MenuItemBlockedReason
          reason={reason}
          label={label}
          side="right"
          render={(blocked) => (
            <DropdownMenuItem variant="destructive" {...blocked} onSelect={() => void remove()}>
              <Trash2 className="size-3.5" />
              {label}
            </DropdownMenuItem>
          )}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
