import { isPluginContentSwitchedOff } from '../../../../shared/plugins/plugin-system-settings'
import type { PluginThemeRegistration } from '../../../../shared/plugins/artifacts/plugin-theme-artifact'
import type { ShownNativeChatSurfaceEntry as Entry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'

export function vettaTheme<T extends Pick<PluginThemeRegistration, 'id' | 'base'>>(
  themes: readonly T[],
  dark: boolean,
  settings?: Parameters<typeof isPluginContentSwitchedOff>[0]
) {
  const base = dark ? 'dark' : 'light'
  for (const family of ['mono', 'classic', 'paper', 'rose-pine', 'sakura']) {
    const theme = themes.find(
      (entry) =>
        entry.base === base &&
        !isPluginContentSwitchedOff(settings, entry.id) &&
        entry.id.endsWith(`/vetta-${family}-${base}`)
    )
    if (theme) {
      return theme
    }
  }
  return null
}

export function conversation(entry: Entry) {
  return JSON.stringify([entry.worktreeId, entry.owner, entry.tab.entityId])
}

export function selectSession(
  entries: readonly Entry[],
  preferred: string | null,
  activeId: string | undefined,
  last: string | null
) {
  return (
    entries.find((item) => conversation(item) === preferred) ??
    entries.find((item) => item.tab.id === activeId) ??
    entries.find((item) => conversation(item) === last) ??
    entries[0] ??
    null
  )
}

export function projectSlots(entries: readonly Entry[], selected: Entry | null, visible = true) {
  let matched = false
  const projected = entries.map((entry) => {
    const show = !matched && selected !== null && conversation(entry) === conversation(selected)
    matched ||= show
    return { ...entry, isActive: visible && show, isFocusedGroup: visible && show }
  })
  if (selected && !matched) {
    projected.push(visible ? selected : { ...selected, isActive: false, isFocusedGroup: false })
  }
  return projected
}
