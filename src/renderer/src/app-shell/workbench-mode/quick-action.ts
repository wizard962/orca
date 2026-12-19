import { PanelsTopLeft } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { CmdJQuickAction } from '@/components/cmd-j/quick-actions'
import { canToggleWorkbench, isVettaActive, toggleWorkbenchMode } from './mode'

export function ideOnlyAction(action: CmdJQuickAction): CmdJQuickAction {
  return {
    ...action,
    isAvailable: (ctx) =>
      isVettaActive() ? { available: false, reason: 'no-active-group' } : action.isAvailable(ctx),
    run: async (ctx) =>
      isVettaActive() ? { status: 'unavailable', reason: 'no-active-group' } : action.run(ctx)
  }
}

export function workbenchQuickAction(): CmdJQuickAction {
  return {
    id: 'workbench.toggle',
    kind: 'action',
    title: translate('keybindings.title.workbenchToggle', 'Toggle Vetta workbench'),
    description: translate('workbench.description', 'Orca IDE ↔ Vetta'),
    icon: PanelsTopLeft,
    verbKeywords: ['vetta', 'orca', 'workbench'],
    isAvailable: () =>
      canToggleWorkbench()
        ? { available: true }
        : { available: false, reason: 'no-active-workspace' },
    run: async () => {
      if (!canToggleWorkbench()) {
        return { status: 'unavailable', reason: 'no-active-workspace' }
      }
      toggleWorkbenchMode()
      return { status: 'ok' }
    }
  }
}
