import { unzipSync } from 'fflate'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { csp } from './csp.mjs'

export function verify(url) {
  const dir = new URL('.', url)
  const read = (path) => readFile(new URL(path, dir), 'utf8')
  test('Orca accepts the v2 manifest without warnings or grants', async () => {
    const { outputFiles } = await build({
      entryPoints: [
        fileURLToPath(new URL('../src/shared/plugins/manifest/plugin-manifest.ts', import.meta.url))
      ],
      nodePaths: [fileURLToPath(new URL('node_modules', import.meta.url))],
      platform: 'node',
      format: 'cjs',
      bundle: true,
      write: false
    })
    const module = { exports: {} }
    const run = (await import('node:vm')).compileFunction(outputFiles[0].text, [
      'module',
      'require'
    ])
    run(module, createRequire(import.meta.url))
    const raw = JSON.parse(await read('orca-plugin.json'))
    const result = module.exports.parsePluginManifest(raw)
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(result.warnings ?? [], [])
    assert.equal(raw.manifestVersion, 2)
    assert.equal(raw.pluginApi, 1)
    assert.equal(raw.execution, 'sandboxed-ui')
    assert.deepEqual(raw.capabilities, [])
    for (const editor of raw.contributes.customEditors) {
      assert.equal(editor.frame, 'isolated')
      assert.equal(editor.entry, 'dist/index.html')
    }
  })
  test('checked-in entry and offline bundle match the source', async () => {
    const html = await read('dist/index.html')
    assert.match(html, /<script type="module" src="\.\/bundle.js"><\/script>/)
    assert.ok(html.includes(await read('../frame.css')))
    const { outputFiles } = await build({
      plugins: [csp],
      entryPoints: [fileURLToPath(new URL('viewer.mjs', dir))],
      bundle: true,
      format: 'esm',
      minify: true,
      legalComments: 'inline',
      target: 'chrome130',
      write: false
    })
    assert.ok(outputFiles[0].text === (await read('dist/bundle.js')), 'Rebuild bundle.js')
    if (dir.pathname.endsWith('/vetta-office-viewer/')) {
      const assets = unzipSync(await readFile(new URL('dist/pdf-assets.bin', dir)))
      for (const name of ['UniGB-UTF16-H.bcmap', 'FoxitSerif.pfb', 'openjpeg.wasm']) {
        assert.ok(assets[name]?.length)
      }
      assert.ok(
        (await read('dist/pdf.worker.js')) ===
          (await read('../node_modules/pdfjs-dist/build/pdf.worker.min.mjs'))
      )
    }
  })
}
