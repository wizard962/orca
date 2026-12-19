import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useEffect } from 'react'
import { selectAgentCliMode } from '@/store/slices/runtime-host-updates/select-agent-cli-mode'
import { scheduleLocalCliChecks } from './local-check-schedule'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'

const LOCAL_TARGET = { kind: 'local' } as const
// Other hosts are checked on chat start or picker open.
export function useLocalAgentCliUpdateCheck(): void {
  const settingsLoaded = useAppStoreKey('settings', (settings) => settings !== null)
  const mode = useAppStoreFields(['settings', 'orcaProfileAuthStatus'], selectAgentCliMode)
  const enabled = mode !== 'off'
  const auto = mode === 'auto' && !isPairedWebClientWindow()
  useEffect(() => {
    if (auto && window.api?.agentCliAutoUpdate) {
      return appStoreActions.followAgentCliAutoUpdate()
    }
    return undefined
  }, [auto])
  const checkAgentCliUpdates = appStoreActions.checkAgentCliUpdates
  const clearAgentCliUpdates = appStoreActions.clearAgentCliUpdates
  useEffect(() => {
    if (!settingsLoaded) {
      return
    }
    if (!enabled) {
      clearAgentCliUpdates()
      return
    }
    return scheduleLocalCliChecks(() => {
      void checkAgentCliUpdates(LOCAL_TARGET, undefined, 'background')
    })
  }, [checkAgentCliUpdates, clearAgentCliUpdates, enabled, settingsLoaded])
}
