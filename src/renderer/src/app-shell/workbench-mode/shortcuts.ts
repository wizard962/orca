import { isIdeCommand } from './commands'
import { useLayoutEffect } from 'react'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { hasModifier } from '../../../../shared/keybindings/parser'
import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import { isNativeChatPromptTarget } from '@/lib/text-input/focus/editable-target'
import type { KeybindingInput, KeybindingOverrides } from '../../../../shared/keybindings/types'
import {
  keybindingMatchesAction,
  keybindingMatchesInput
} from '../../../../shared/keybindings/matching'
import {
  textInputOwnsComposition,
  shortcutProducesText
} from '../../../../shared/keybindings/text-input-shortcut-policy'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { shortcutPlatform } from '../chrome/app-window-chrome'

// Editor commands are disabled at their owners. Their chords also belong to chat.
const hiddenActions = KEYBINDING_DEFINITIONS.filter(
  ({ id }) => !id.startsWith('editor.') && isIdeCommand(id)
)

export function blocksIdeShortcut(
  event: KeybindingInput & { target: EventTarget | null },
  platform: NodeJS.Platform,
  bindings?: KeybindingOverrides
): boolean {
  if (
    keybindingMatchesAction('chat.find', event, platform, bindings) ||
    keybindingMatchesInput('Mod+Shift+V', event, platform) ||
    (keybindingMatchesInput('Mod+Shift+Enter', event, platform) &&
      isNativeChatPromptTarget(event.target))
  ) {
    return false
  }
  return hiddenActions.some(({ id }) => keybindingMatchesAction(id, event, platform, bindings))
}

export function useVettaShortcuts(visible: boolean) {
  const bindings = useAppStoreKey('keybindings')
  useLayoutEffect(() => {
    if (!visible) {
      return
    }
    const guard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        textInputOwnsComposition(event) ||
        shortcutProducesText(event, shortcutPlatform) ||
        (!event.altKey && !event.ctrlKey && !hasModifier(event, 'meta') && event.key.length === 1)
      ) {
        return
      }
      if (blocksIdeShortcut(event, shortcutPlatform, bindings) && !isModalBackdropShown()) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    addAppKeyListener('keydown', guard, { first: true })
    return () => removeAppKeyListener('keydown', guard)
  }, [bindings, visible])
}
