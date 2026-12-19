import { PDFAssets } from './pdf-assets.mjs'
import { renderAsync } from 'docx-preview'
import { PptxViewer, buildPresentation, parseZip } from '@aiden0z/pptx-renderer'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import { watch, main, element, status, bar, button } from '../frame.mjs'
import { boundedArchive, limits, format } from './archive.mjs'
import { spreadsheet } from './sheet.mjs'

GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href
function pages(count, draw, signal, fail) {
  if (!count) {
    throw new Error('No pages found.')
  }
  let index = 0
  const previous = button('Previous', () => show(index - 1))
  const label = element('span')
  bar.append(label)
  const next = button('Next', () => show(index + 1))
  async function show(page) {
    index = page
    previous.disabled = next.disabled = true
    label.textContent = `${page + 1} / ${count}`
    try {
      await draw(page)
    } catch (error) {
      fail(error)
    }
    if (signal.aborted) {
      return
    }
    previous.disabled = index === 0
    next.disabled = index === count - 1
  }
  return show(0)
}
async function pdf(bytes, signal, fail) {
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    CMapReaderFactory: PDFAssets,
    StandardFontDataFactory: PDFAssets,
    WasmFactory: PDFAssets,
    useWorkerFetch: false,
    maxImageSize: 16777216,
    useSystemFonts: true
  })
  signal.addEventListener('abort', () => void task.destroy())
  const doc = await task.promise
  signal.throwIfAborted()
  const canvas = element('canvas')
  main.className = 'center'
  main.append(canvas)
  await pages(
    doc.numPages,
    async (index) => {
      const page = await doc.getPage(index + 1)
      signal.throwIfAborted()
      const { width, height } = page.getViewport({ scale: 1 })
      const scale = Math.min(
        2,
        8192 / Math.max(width, height),
        Math.sqrt(12000000 / (width * height))
      )
      const viewport = page.getViewport({ scale })
      canvas.width = viewport.width
      canvas.height = viewport.height
      canvas.style.maxWidth = '100%'
      try {
        await page.render({ canvas, viewport }).promise
      } finally {
        page.cleanup()
      }
    },
    signal,
    fail
  )
}
async function preview(type, bytes, signal, fail) {
  const kind = format(type)
  if (kind === 'pdf') {
    return pdf(bytes, signal, fail)
  }
  const data = type === 'xls' && new Uint8Array(bytes)[0] !== 0x50 ? bytes : boundedArchive(bytes)
  if (kind === 'sheet') {
    return spreadsheet(data, signal)
  }
  if (kind === 'docx') {
    const container = element('div')
    await renderAsync(data, container, undefined, { renderAltChunks: false, useBase64URL: true })
    signal.throwIfAborted()
    for (const link of container.querySelectorAll('a')) {
      link.removeAttribute('href')
    }
    const host = element('div')
    host.attachShadow({ mode: 'closed' }).append(container)
    main.append(host)
    return
  }
  const slides = buildPresentation(await parseZip(data, limits))
  signal.throwIfAborted()
  const stage = element('div')
  stage.className = 'slide'
  main.append(stage)
  const viewer = new PptxViewer(stage, { fitMode: 'contain', pdfjs: false })
  signal.addEventListener('abort', () => viewer.destroy())
  viewer.load(slides)
  await pages(slides.slides.length, (i) => viewer.renderSlide(i), signal, fail)
}
watch(({ fileType, content: { bytes } }, signal, fail) => {
  const start = async () => {
    bar.replaceChildren()
    status.textContent = `Opening ${fileType.toUpperCase()}…`
    await new Promise((resolve) => requestAnimationFrame(resolve))
    signal.throwIfAborted()
    await preview(fileType, bytes, signal, fail)
    if (!signal.aborted && status.textContent.startsWith('Opening ')) {
      status.replaceChildren()
    }
  }
  if (bytes.byteLength > 64 * 1024 * 1024) {
    throw new Error('File exceeds Orca’s 64 MiB limit.')
  }
  if (bytes.byteLength > 16 * 1024 * 1024) {
    status.textContent = 'Large file (over 16 MiB). Preview may use significant memory.'
    button('Open preview', () => start().catch(fail))
  } else {
    return start()
  }
})
