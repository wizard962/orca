import { zipSync } from 'fflate'
import { csp } from './csp.mjs'
import { build } from 'esbuild'
import { readdir, copyFile, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('.', import.meta.url)))
for (const name of process.argv[2] ? [process.argv[2]] : ['svg', 'office', 'media']) {
  const dir = `vetta-${name}-viewer`
  const out = `${dir}/dist`
  const manifest = JSON.parse(await readFile(`${dir}/orca-plugin.json`, 'utf8'))
  await build({
    plugins: [csp],
    entryPoints: [`${dir}/viewer.mjs`],
    bundle: true,
    format: 'esm',
    minify: true,
    legalComments: 'inline',
    outfile: `${out}/bundle.js`,
    target: 'chrome130'
  })
  const css = await readFile('frame.css', 'utf8')
  await writeFile(
    `${out}/index.html`,
    `<body>
<title>${manifest.name}</title>
<style>${css}</style>
<header></header><output role="status"></output><main></main>
<script type="module" src="./bundle.js"></script>
</body>\n`
  )
  if (name === 'office') {
    await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', `${out}/pdf.worker.js`)
    const licenses = [await readFile('node_modules/echarts/licenses/LICENSE-d3', 'utf8')]
    const assets = {}
    for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
      const root = `node_modules/pdfjs-dist/${folder}`
      for (const file of (await readdir(root)).sort()) {
        const bytes = await readFile(`${root}/${file}`)
        if (file.startsWith('LICENSE')) {
          licenses.push(`${file}\n${bytes.toString()}`)
        } else if (!file.endsWith('.js')) {
          assets[file] = bytes
        }
      }
    }
    await writeFile(`${out}/pdf-assets.bin`, zipSync(assets, { mtime: new Date(2000, 0, 1) }))
    for (const pkg of [
      '@aiden0z/pptx-renderer',
      'docx-preview',
      'fflate',
      'xlsx',
      'pdfjs-dist',
      'jszip',
      'echarts',
      'zrender',
      'tslib',
      'pako',
      'lie',
      'immediate',
      'setimmediate',
      'readable-stream',
      'inherits',
      'safe-buffer',
      'string_decoder',
      'util-deprecate',
      'process-nextick-args',
      'core-util-is',
      'isarray'
    ]) {
      const root = `node_modules/${pkg}`
      const meta = JSON.parse(await readFile(`${root}/package.json`, 'utf8'))
      const files = (await readdir(root)).filter((f) => /^(license|notice)(\..*)?$/i.test(f))
      licenses.push(
        `${pkg} ${meta.version} ${meta.license}`,
        ...(await Promise.all(files.map((f) => readFile(`${root}/${f}`, 'utf8'))))
      )
    }
    await writeFile(`${dir}/THIRD-PARTY.txt`, licenses.join('\n\n').replaceAll('\r\n', '\n'))
  }
}

if (!process.argv[2]) {
  await build({
    stdin: { contents: "export {parse, stringify} from 'yaml'", resolveDir: process.cwd() },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    minify: true,
    outfile: 'vetta-wiki/dist/yaml.mjs'
  })
}
