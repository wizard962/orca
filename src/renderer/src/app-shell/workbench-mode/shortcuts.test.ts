// @vitest-environment happy-dom
import { blocksIdeShortcut } from './shortcuts'
import { workbenchCommands } from './commands'
import { setWorkbenchAvailable, isVettaActive, toggleWorkbenchMode } from './mode'
import { expect, it } from 'vitest'
import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import {
  dispatchLazyAppActions,
  DEFERRED_APP_ACTIONS_NO_PLUGINS
} from '@/hooks/app-commands/global-keybinding-fast-path'

it('routes the configured chord through deferred app command dispatch and releases the default', async () => {
  const overrides = { 'workbench.toggle': ['Mod+Shift+F9'] }
  expect(
    keybindingMatchesAction(
      'workbench.toggle',
      { code: 'KeyJ', key: 'j', metaKey: true, shiftKey: true, altKey: true },
      'darwin'
    )
  ).toBe(true)
  expect(
    keybindingMatchesAction(
      'workbench.toggle',
      { code: 'KeyJ', key: 'j', metaKey: true, shiftKey: true, altKey: true },
      'darwin',
      overrides
    )
  ).toBe(false)
  setWorkbenchAvailable(true)
  const claimed = dispatchLazyAppActions(
    DEFERRED_APP_ACTIONS_NO_PLUGINS,
    (id) =>
      keybindingMatchesAction(
        id,
        { key: 'F9', code: 'F9', ctrlKey: true, shiftKey: true },
        'linux',
        overrides
      ),
    () => workbenchCommands(new Map())
  )
  expect(claimed).toBe(true)
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(isVettaActive()).toBe(true)
  const commands = workbenchCommands(
    new Map([
      ['sidebar.left.toggle', () => true],
      ['terminal.toggleNativeChat', () => true],
      ['terminal.splitRight', () => true],
      ['editor.save', () => true],
      ['workspace.rename', () => true],
      ['workspace.openBoard', () => true],
      ['tab.newAgent', () => true],
      ['terminal.paste', () => true]
    ])
  )
  expect([...commands.keys()]).toEqual(['terminal.paste', 'workbench.toggle'])
  toggleWorkbenchMode()
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(isVettaActive()).toBe(false)
  setWorkbenchAvailable(false)
})

it.each(['darwin', 'linux', 'win32'] as const)(
  'preserves chat chords while blocking IDE pane commands on %s',
  (platform) => {
    const prompt = document.createElement('div')
    prompt.setAttribute('data-native-chat-prompt-editor', '')
    const mod = platform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
    const key = (code: string, shiftKey = false) => ({
      ...mod,
      key: code.replace(/^Key/, ''),
      code,
      shiftKey,
      target: prompt
    })
    expect(blocksIdeShortcut(key('KeyF'), platform)).toBe(false)
    expect(blocksIdeShortcut(key('KeyV', true), platform, { 'tab.rename': ['Mod+Shift+V'] })).toBe(
      false
    )
    expect(blocksIdeShortcut(key('Enter', true), platform)).toBe(false)
    expect(blocksIdeShortcut({ ...key('Enter', true), target: document.body }, platform)).toBe(true)
    expect(blocksIdeShortcut(key('KeyB'), platform)).toBe(true)
    expect(blocksIdeShortcut(key('KeyB'), platform, { 'chat.find': ['Mod+B'] })).toBe(false)
    expect(blocksIdeShortcut(key('KeyS'), platform)).toBe(false)
  }
)
