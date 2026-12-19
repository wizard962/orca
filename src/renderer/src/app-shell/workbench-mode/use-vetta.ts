import { useAppStoreFieldsWhen } from '@/store/use-app-store-keys'
import { useWorkbenchPhase } from './mode'

export function useVetta() {
  const phase = useWorkbenchPhase()
  return useAppStoreFieldsWhen(
    phase === 'vetta',
    ['activeView', 'activeWorktreeId', 'activePendingCreationId', 'persistedUIReady'],
    (s) =>
      s.persistedUIReady &&
      !s.activePendingCreationId &&
      s.activeView === 'terminal' &&
      !!s.activeWorktreeId,
    false
  )
}
