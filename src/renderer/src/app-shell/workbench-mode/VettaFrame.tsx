import { useVettaShortcuts } from './shortcuts'
import { Component, useLayoutEffect, useState, type ReactNode } from 'react'
import { PanelLeft, PanelRight, PanelsTopLeft, Settings } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-client'
import { isPairedWebClientWindow } from '../chrome/desktop-window-chrome'
import { hasMacTrafficLights, MAC_TRAFFIC_LIGHTS_WIDTH } from '../chrome/app-window-chrome'
import {
  leaveWorkbench,
  setWorkbenchAvailable,
  toggleWorkbenchMode,
  useWorkbenchPhase
} from './mode'
import { useSessions } from './sessions'
import { conversation, selectSession } from './selection'
import { useVettaChat } from './ChatPortal'
import { SessionActions } from './SessionActions'
import { NewChat } from './NewChat'
import { Preview } from './Preview'
import './vetta.css'

class VettaBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    leaveWorkbench()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function useWorkbenchReady() {
  return useAppStoreKey('persistedUIReady') && isMainWindow() && !isPairedWebClientWindow()
}

export function WorkbenchLayer({ workspaceActive }: { workspaceActive: boolean }) {
  const ready = useWorkbenchReady()
  const id = useAppStoreKey('activeWorktreeId')
  const pending = useAppStoreKey('activePendingCreationId')
  const phase = useWorkbenchPhase()
  const available = ready && workspaceActive && !pending && !!id
  useLayoutEffect(() => {
    setWorkbenchAvailable(available)
    if ((!ready || !id || pending || (phase === 'entering' && !available)) && phase !== 'orca') {
      leaveWorkbench()
    }
    return () => setWorkbenchAvailable(false)
  }, [available, id, pending, phase, ready])
  return phase === 'vetta' && id ? (
    <VettaBoundary>
      <VettaFrame key={id} worktreeId={id} visible={available} />
    </VettaBoundary>
  ) : null
}

let lastSession: string | null = null
function VettaFrame({ worktreeId, visible }: { worktreeId: string; visible: boolean }) {
  useVettaShortcuts(visible)
  const t = useTranslate()
  const isFullScreen = useAppStoreKey('isFullScreen')
  const { entries, activeId } = useSessions(worktreeId)
  const [preferred, choose] = useState<string | null>(null)
  const [outlet, setOutlet] = useState<HTMLElement | null>(null)
  const [navigation, setNavigation] = useState<boolean>()
  const [drawer, setDrawer] = useState(false)
  const selected = selectSession(entries, preferred, activeId, lastSession)
  useLayoutEffect(() => {
    if (selected) {
      lastSession = conversation(selected)
    }
    useVettaChat.setState({ entry: selected, outlet, visible })
    return () => {
      useVettaChat.setState({ entry: null, outlet: null, visible: false })
    }
  }, [selected, outlet, visible])
  function closeMobileNavigation() {
    if (window.matchMedia('(width < 640px)').matches) {
      setNavigation(false)
    }
  }
  const name = t('workbench.name', 'Vetta')
  const label = selected?.tab.customLabel || selected?.tab.label || name
  return (
    <section
      hidden={!visible}
      inert={!visible}
      data-workbench-mode="vetta"
      className="fixed inset-0 z-20 flex flex-col bg-background text-foreground"
    >
      <header
        data-window-controls-inset=""
        className="flex h-11 shrink-0 items-center gap-1 px-2"
        style={{
          paddingLeft: hasMacTrafficLights && !isFullScreen ? MAC_TRAFFIC_LIGHTS_WIDTH : undefined,
          paddingRight: 'calc(var(--window-controls-width, 0px) + 8px)'
        }}
      >
        <div className="window-controls-leading-spacer" aria-hidden />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('workbench.sessions', 'Chats')}
          onClick={() =>
            setNavigation((value) => !(value ?? window.matchMedia('(min-width: 640px)').matches))
          }
        >
          <PanelLeft />
        </Button>
        <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{label}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('workbench.settings', 'Settings')}
          onClick={() => appStoreActions.openSettingsPage()}
        >
          <Settings />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('workbench.preview', 'Saved file preview')}
          aria-expanded={drawer}
          onClick={() => {
            closeMobileNavigation()
            setDrawer(!drawer)
          }}
        >
          <PanelRight />
        </Button>
        <Button variant="outline" size="sm" onClick={toggleWorkbenchMode}>
          <PanelsTopLeft />
          {t('workbench.return', 'Back to Orca IDE')}
        </Button>
      </header>
      <div className="relative flex min-h-0 flex-1">
        <nav
          data-open={navigation}
          className="scrollbar-sleek w-[220px] shrink-0 overflow-auto border-r border-border/60 bg-muted p-2"
        >
          <NewChat
            worktreeId={worktreeId}
            onCreate={() => {
              choose(null)
              closeMobileNavigation()
            }}
          />
          {entries.map((entry) => {
            const key = conversation(entry)
            return (
              <div
                key={key}
                data-current={entry === selected}
                className="group/session flex items-center rounded-md hover:bg-accent/50 data-[current=true]:bg-accent data-[current=true]:font-medium data-[current=true]:ring-1 data-[current=true]:ring-inset data-[current=true]:ring-border"
              >
                <button
                  type="button"
                  aria-current={entry === selected}
                  className="flex h-8 min-w-0 flex-1 cursor-pointer items-center rounded-md pl-3 pr-1 text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => {
                    choose(key)
                    closeMobileNavigation()
                  }}
                >
                  <span className="truncate">{entry.tab.customLabel || entry.tab.label}</span>
                </button>
                <SessionActions entry={entry} />
              </div>
            )
          })}
        </nav>
        <main ref={setOutlet} className="relative min-w-0 flex-1">
          {!selected && (
            <div className="mx-auto flex h-full w-fit flex-col items-center justify-center gap-3">
              <h1 className="font-medium">{name}</h1>
              <NewChat worktreeId={worktreeId} onCreate={() => choose(null)} />
            </div>
          )}
        </main>
        <aside hidden={!drawer} className="w-[360px] max-w-full shrink-0 border-l bg-card">
          <Preview worktreeId={worktreeId} />
        </aside>
      </div>
    </section>
  )
}
