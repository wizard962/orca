import { useLayoutEffect } from 'react'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { hasModifier } from '../../../../shared/keybindings/parser'
import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import {
  textInputOwnsComposition,
  shortcutProducesText
} from '../../../../shared/keybindings/text-input-shortcut-policy'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { shortcutPlatform } from '../chrome/app-window-chrome'

const hiddenActions = KEYBINDING_DEFINITIONS.filter(
  ({ id }) =>
    id.startsWith('sidebar.') ||
    id.startsWith('floating') ||
    id.startsWith('tab.') ||
    id.startsWith('terminal.split') ||
    id === 'terminal.equalizePaneSizes' ||
    id === 'terminal.expandPane'
)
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
      if (
        hiddenActions.some(({ id }) =>
          keybindingMatchesAction(id, event, shortcutPlatform, bindings)
        ) &&
        !isModalBackdropShown()
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    addAppKeyListener('keydown', guard, { first: true })
    return () => removeAppKeyListener('keydown', guard)
  }, [bindings, visible])
}
