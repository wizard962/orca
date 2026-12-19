import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { canToggleWorkbench, isVettaActive, toggleWorkbenchMode } from './mode'

export function isIdeCommand(id: KeybindingActionId): boolean {
  return (
    id.startsWith('sidebar.') ||
    id.startsWith('floating') ||
    id.startsWith('tab.') ||
    id.startsWith('editor.') ||
    id.startsWith('terminal.split') ||
    id.startsWith('terminal.focus') ||
    id === 'terminal.toggleNativeChat' ||
    id === 'terminal.equalizePaneSizes' ||
    id === 'terminal.expandPane' ||
    id === 'terminal.closePane' ||
    id === 'workspace.rename' ||
    id === 'workspace.openBoard'
  )
}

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
      if (isIdeCommand(id)) {
        handlers.delete(id)
      }
    }
  }
  return handlers
}
