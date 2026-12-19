import { Suspense } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { isSingleWorkspaceWindow } from '@/lib/workspace/ownership/window-ownership-client'
import type { FloatingWorkspacePanelState } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { OverlayBoundary } from '../root-surfaces/app-root-surface-boundaries'
import { FloatingTerminalPanel, StatusBar } from '../root-surfaces/app-root-lazy-surfaces'
import { useVetta } from './use-vetta'

export function IdeOverlays({
  floatingWorkspace
}: {
  floatingWorkspace: FloatingWorkspacePanelState
}) {
  const t = useTranslate()
  const vetta = useVetta()
  const activeView = useAppStoreKey('activeView')
  const statusBarVisible = useAppStoreKey('statusBarVisible')
  return (
    <div
      className="contents"
      inert={vetta}
      aria-hidden={vetta || undefined}
      style={vetta ? { visibility: 'hidden', pointerEvents: 'none' } : undefined}
    >
      {floatingWorkspace.shouldMountPanel ? (
        <Suspense fallback={null}>
          <OverlayBoundary
            boundaryId="overlay.floating-workspace"
            resetKey={floatingWorkspace.open}
            title={t('auto.App.1b3024bcd6', 'The floating workspace hit an error.')}
            description={t(
              'auto.App.7cbfbf622f',
              'Retry the floating workspace or close and reopen it.'
            )}
          >
            <FloatingTerminalPanel
              open={floatingWorkspace.open}
              onOpenChange={floatingWorkspace.setOpenWithFocus}
              tourInteractionSnapshot={floatingWorkspace.tourInteractionSnapshotRef.current}
            />
          </OverlayBoundary>
        </Suspense>
      ) : null}
      {statusBarVisible && !isSingleWorkspaceWindow() ? (
        <Suspense fallback={<div className="h-6 min-h-[24px] shrink-0 bg-shell-frame" />}>
          <OverlayBoundary
            boundaryId="overlay.status-bar"
            resetKey={activeView}
            title={t('auto.App.2e8ff36f94', 'The status bar hit an error.')}
            description={t('auto.App.8a023cea1f', 'Retry the status bar to remount its controls.')}
          >
            <StatusBar floatingTerminalOpen={floatingWorkspace.open} />
          </OverlayBoundary>
        </Suspense>
      ) : null}
    </div>
  )
}
