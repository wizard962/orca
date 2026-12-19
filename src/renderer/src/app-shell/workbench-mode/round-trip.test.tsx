// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { usePluginThemeStore } from '@/store/plugins/appearance/plugin-themes'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { MATCH_TERMINAL_APP_THEME } from '../../../../shared/plugins/appearance/plugin-theme-settings'
import { useAppThemePaint } from '../appearance/use-app-theme-paint'
import { readCachedPluginAppTheme } from '../appearance/document-theme'
import { ChatPortal } from './ChatPortal'
import { setWorkbenchAvailable, toggleWorkbenchMode } from './mode'

vi.mock('../appearance/plugin-theme-tokens', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  browserColorProbe: (await import('../../../../shared/terminal-themes/terminal-title-contrast'))
    .parseTerminalColor
}))

const initial = useAppStore.getState()
const registry = usePluginThemeStore.getState()
afterEach(() => {
  cleanup()
  setWorkbenchAvailable(false)
  useAppStore.setState(initial, true)
  usePluginThemeStore.setState(registry, true)
})

it('preserves the same draft node across both portal moves outside the inert shell', () => {
  const outlet = document.createElement('main')
  document.body.appendChild(outlet)
  const view = (target: HTMLElement | null) => (
    <div inert={!!target}>
      <ChatPortal outlet={target}>
        <textarea />
      </ChatPortal>
    </div>
  )
  const { container, rerender } = render(view(null))
  const draft = container.querySelector('textarea')!
  draft.value = 'unsent'
  rerender(view(outlet))
  expect(outlet.querySelector('textarea')).toBe(draft)
  expect(draft.closest('[inert]')).toBeNull()
  rerender(view(null))
  expect(container.querySelector('textarea')).toBe(draft)
  expect(draft.value).toBe('unsent')
  outlet.remove()
})

async function toggle() {
  await act(async () => {
    toggleWorkbenchMode()
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

it.each([false, true])(
  'restores the original theme without caching Vetta (Match Terminal enabled = %s)',
  async (matchTerminal) => {
    const settings = createGlobalSettingsFixture({
      theme: 'dark',
      pluginAppThemeDark: matchTerminal ? MATCH_TERMINAL_APP_THEME : null,
      pluginSystemEnabled: true
    })
    useAppStore.setState({
      settings,
      activeView: 'terminal',
      activeWorktreeId: 'folder',
      activePendingCreationId: null,
      persistedUIReady: true
    })
    usePluginThemeStore.setState({
      loaded: true,
      entries: [
        {
          id: 'plugin:example/vetta-mono-dark',
          base: 'dark',
          revision: '1',
          label: 'Mono',
          pluginKey: 'example',
          pluginName: 'Example',
          tokens: { '--background': '#101010', '--foreground': '#ffffff' }
        }
      ]
    })
    setWorkbenchAvailable(true)
    const { result } = renderHook(() => useAppThemePaint())
    const original = readCachedPluginAppTheme()
    const before = result.current.appTheme?.id
    await toggle()
    expect(result.current.appTheme?.id).toBe('plugin:example/vetta-mono-dark')
    expect(readCachedPluginAppTheme()).toEqual(original)
    act(() => useAppStore.setState({ activeView: 'settings' }))
    expect(result.current.appTheme?.id).toBe(before)
    act(() => useAppStore.setState({ activeView: 'terminal' }))
    expect(result.current.appTheme?.id).toBe('plugin:example/vetta-mono-dark')
    await toggle()
    expect(result.current.appTheme?.id).toBe(before)
    expect(useAppStore.getState().settings).toBe(settings)
  }
)
