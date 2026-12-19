import { shouldUseCssAnchorPositioning } from '@/components/tab-group/retained-pane/RetainedPaneHost'
import { create } from 'zustand'
import { useCallback, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ShownNativeChatSurfaceEntry } from '@/components/native-chat/pane/routing/native-chat-surface-slots'

export const useVettaChat = create<{
  entry: ShownNativeChatSurfaceEntry | null
  outlet: HTMLElement | null
  visible: boolean
}>(() => ({ entry: null, outlet: null, visible: false }))

// The portal target never changes. Moving its container keeps React, the editor and the draft alive.
export function ChatPortal({
  outlet,
  children
}: {
  outlet: HTMLElement | null
  children: ReactNode
}) {
  const [container] = useState(() => document.createElement('div'))
  const home = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) {
        return
      }
      // An extra containing block would put the sibling group anchor out of scope.
      container.className = shouldUseCssAnchorPositioning()
        ? 'contents'
        : 'absolute inset-0 pointer-events-none'
      const parent = outlet ?? node
      parent.appendChild(container)
      return () => container.remove()
    },
    [container, outlet]
  )
  return (
    <>
      <div ref={home} className="contents" />
      {createPortal(children, container)}
    </>
  )
}
