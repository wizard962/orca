import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { verify } from '../verify.mjs'
import { sanitize } from './sanitize.mjs'
verify(import.meta.url)
const { DOMParser, XMLSerializer } = new JSDOM('').window
Object.assign(globalThis, { DOMParser, XMLSerializer })
test('SVG keeps local paint references and rejects active or remote content', () => {
  const clean =
    sanitize(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="bad()">
 <script>bad()</script><style>@import 'evil'</style><foreignObject>bad</foreignObject>
 <use xlink:href="//evil"/><use href="javascript:bad()"/><image href="data:evil"/>
 <path style="fill:url(//evil)" stroke="url(evil)" fill="url(#paint)"><set attributeName="href" to="evil"/></path>
 <use href="#ok"/><?xml-stylesheet href="evil"?></svg>`)
  assert.doesNotMatch(clean, /bad|evil|onload|<script|<style|<foreignObject|<set/)
  assert.match(clean, /fill="url\(#paint\)"/)
  assert.match(clean, /href="#ok"/)
  assert.throws(() => sanitize('<!DOCTYPE svg><svg/>'), /disabled/)
})
