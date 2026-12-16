import { unzipSync } from 'fflate'

let resources
export class PDFAssets {
  async fetch({ name, filename }) {
    resources ??= fetch(new URL('./pdf-assets.bin', import.meta.url))
      .then((response) => response.arrayBuffer())
      .then((data) => unzipSync(new Uint8Array(data)))
    const file = name ? name + '.bcmap' : filename
    const bytes = (await resources)[file]
    if (!(bytes instanceof Uint8Array)) throw Error('Missing PDF resource: ' + file)
    return name ? { cMapData: bytes, isCompressed: true } : bytes
  }
}
