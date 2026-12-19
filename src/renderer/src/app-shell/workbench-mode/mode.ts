import { useSyncExternalStore } from 'react'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'

type Phase = 'orca' | 'entering' | 'vetta' | 'leaving'

export function createModeMachine(prepare: () => () => void, settle: () => Promise<void>) {
  let phase: Phase = 'orca'
  let generation = 0
  let restore: (() => void) | undefined
  const listeners = new Set<() => void>()
  function publish(next: Phase) {
    phase = next
    for (const notify of listeners) {
      notify()
    }
  }
  async function request(enter: boolean): Promise<void> {
    if (enter ? phase !== 'orca' : phase === 'orca' || phase === 'leaving') {
      return
    }
    const token = ++generation
    publish(enter ? 'entering' : 'leaving')
    try {
      if (enter) {
        restore = prepare()
      }
      await settle()
      if (token !== generation) {
        return
      }
      if (!enter) {
        restore?.()
      }
      publish(enter ? 'vetta' : 'orca')
    } catch {
      if (token === generation) {
        publish('orca')
      }
    } finally {
      if (token === generation && phase === 'orca') {
        restore = undefined
      }
    }
  }
  return {
    request,
    read: (): Phase => phase,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

function captureReturnPoint() {
  const focus = document.activeElement
  const anchors = Array.from(
    document.querySelectorAll<HTMLElement>('[data-native-chat-scroll]'),
    (scroll) => {
      const top = scroll.getBoundingClientRect().top
      const row = Array.from(
        scroll.querySelectorAll<HTMLElement>('[data-native-chat-row-key]')
      ).find((el) => el.getBoundingClientRect().bottom > top)
      const offset = row ? row.getBoundingClientRect().top - top : null
      const key = row?.dataset.nativeChatRowKey
      const bottom = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 2
      return () => {
        if (!scroll.isConnected || !scroll.clientHeight || !key || offset === null) {
          return
        }
        const anchor = scroll.querySelector<HTMLElement>(
          `[data-native-chat-row-key="${CSS.escape(key)}"]`
        )
        if (bottom) {
          scroll.scrollTop = scroll.scrollHeight
        } else if (anchor) {
          scroll.scrollTop +=
            anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top - offset
        }
      }
    }
  )
  return () => {
    window.dispatchEvent(new Event(SYNC_FIT_PANES_EVENT))
    for (const restore of anchors) {
      restore()
    }
    if (
      focus instanceof HTMLElement &&
      focus.isConnected &&
      !focus.closest('[inert]') &&
      !document.querySelector('[aria-modal="true"]')
    ) {
      focus.focus({ preventScroll: true })
    }
  }
}

const mode = createModeMachine(
  captureReturnPoint,
  () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
)
let available = false
export function setWorkbenchAvailable(value: boolean) {
  available = value
}
export function canToggleWorkbench() {
  return available && (mode.read() === 'orca' || mode.read() === 'vetta')
}
export function toggleWorkbenchMode() {
  if (canToggleWorkbench()) {
    void mode.request(mode.read() === 'orca')
  }
}
export function leaveWorkbench() {
  void mode.request(false)
}
export function isVettaActive() {
  return available && mode.read() === 'vetta'
}
export function useWorkbenchPhase() {
  return useSyncExternalStore(mode.subscribe, mode.read)
}
