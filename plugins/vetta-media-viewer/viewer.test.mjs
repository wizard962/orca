import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import { verify } from '../verify.mjs'
import { mediaSource } from './media.mjs'
verify(import.meta.url)
test('switching and closing dispose exactly the corresponding Blob URLs', () => {
  const first = new AbortController(),
    second = new AbortController()
  const a = mediaSource('mp3', new ArrayBuffer(4), first.signal)
  assert.equal(resolveObjectURL(a.url).type, 'audio/mpeg')
  first.abort()
  const b = mediaSource('mp4', new ArrayBuffer(2), second.signal)
  assert.equal(resolveObjectURL(a.url), undefined)
  assert.equal(resolveObjectURL(b.url).size, 2)
  second.abort()
  assert.equal(resolveObjectURL(b.url), undefined)
})
test('oversize media recommends the native player before allocating a Blob', () => {
  assert.throws(
    () => mediaSource('mp4', { byteLength: 48 * 1024 * 1024 + 1 }, new AbortController().signal),
    /native player/
  )
})

test('decode errors revoke the live Blob immediately, before the next document or unload', async () => {
  const { JSDOM } = await import('jsdom')
  const { window } = new JSDOM('<header></header><output></output><main></main>')
  const { document, HTMLMediaElement } = window
  // JSDOM has no media engine. Exercise the real error handlers and Node's Blob registry.
  HTMLMediaElement.prototype.pause = HTMLMediaElement.prototype.load = () => {}
  let update
  const doc = (fileType, version) => ({ fileType, version, content: { bytes: new ArrayBuffer(4) } })
  window.orca = {
    document: {
      onDidChange(callback) {
        update = callback
        return { dispose() {} }
      },
      async get() {
        return doc('png', 1)
      }
    }
  }
  Object.assign(globalThis, { window, document })
  try {
    await import('./viewer.mjs')
    for (const [index, type] of ['png', 'mp3', 'mp4'].entries()) {
      update(doc(type, index + 1))
      await Promise.resolve()
      const target = document.querySelector('main').firstElementChild
      const url = target.src
      assert.ok(resolveObjectURL(url))
      target.dispatchEvent(new window.Event('error'))
      assert.equal(resolveObjectURL(url), undefined)
      if (target instanceof HTMLMediaElement) {
        assert.equal(target.hasAttribute('src'), false)
      }
    }
  } finally {
    window.dispatchEvent(new window.Event('pagehide'))
    window.close()
    delete globalThis.window
    delete globalThis.document
  }
})
