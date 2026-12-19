import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { canToggleWorkbench, isVettaActive, toggleWorkbenchMode } from './mode'

export function workbenchCommands(
  handlers: Map<KeybindingActionId, () => boolean>,
  input?: { preventDefault: () => void }
) {
  handlers.set('workbench.toggle', () => {
    if (!canToggleWorkbench()) {
      return false
    }
    input?.preventDefault()
    toggleWorkbenchMode()
    return true
  })
  if (isVettaActive()) {
    for (const id of handlers.keys()) {
      if (id.startsWith('sidebar.') || id.startsWith('floating')) {
        handlers.delete(id)
      }
    }
  }
  return handlers
}
