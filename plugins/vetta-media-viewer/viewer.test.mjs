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
