import { makeBrowserTab } from '@/store/slices/browser/browser-tab.test-fixture'
import { expect, it } from 'vitest'
import { createTestStore } from '@/store/testing/app-store-test-fixture'
import { createSessionWriteSubscriber } from './session-write-subscriber'

it('coalesces background selections into only the changed workspace entries', async () => {
  const store = createTestStore()
  const browser = makeBrowserTab({ id: 'browser', worktreeId: 'wt', url: 'https://example.test/' })
  const others = Object.fromEntries(
    Array.from({ length: 1800 }, (_, i) => [`other-${i}`, `tab-${i}`])
  )
  store.setState({
    activeWorktreeId: 'other-0',
    tabsByWorktree: {
      wt: [
        {
          id: 'terminal',
          worktreeId: 'wt',
          title: 'Terminal',
          ptyId: null,
          customTitle: null,
          color: null,
          sortOrder: 0,
          createdAt: 0
        }
      ]
    },
    browserTabsByWorktree: { wt: [browser] },
    activeTabIdByWorktree: others,
    activeBrowserTabIdByWorktree: others,
    activeTabTypeByWorktree: Object.fromEntries(
      Object.keys(others).map((id) => [id, 'terminal' as const])
    ),
    activeBrowserTabId: 'tab-0',
    activeTabId: 'tab-0',
    activeTabType: 'terminal'
  })
  const writes: unknown[] = []
  let flush!: () => Promise<void>
  const stop = createSessionWriteSubscriber({
    store,
    onReady: ({ runHydration, flushNow }) => {
      flush = flushNow
      runHydration(() => store.setState({ workspaceSessionReady: true, hydrationSucceeded: true }))
    },
    persist: ({ patch }) => {
      writes.push({ whole: patch })
    },
    persistKeyed: (_, build) => {
      const write = build()
      if (!write) {
        return null
      }
      writes.push(write)
      return Promise.resolve()
    }
  })
  try {
    store.getState().setActiveTabForWorktree('wt', 'first')
    store.getState().setActiveTab('terminal')
    store.getState().setActiveBrowserTab(browser.id)
    await flush()
    store.getState().setActiveTabForWorktree('wt', 'terminal')
    store.getState().setActiveBrowserTab(browser.id)
    await flush()
    expect(writes).toEqual([
      {
        entries: {
          activeTabIdByWorktree: { wt: 'terminal' },
          activeBrowserTabIdByWorktree: { wt: 'browser' },
          activeTabTypeByWorktree: { wt: 'browser' }
        }
      }
    ])
    expect(store.getState()).toMatchObject({
      activeBrowserTabId: 'tab-0',
      activeTabId: 'tab-0',
      activeTabType: 'terminal'
    })
  } finally {
    stop()
  }
})
