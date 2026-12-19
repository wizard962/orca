import { unzipSync } from 'fflate'

let resources
export class PDFAssets {
  async fetch({ name, filename }) {
    resources ??= fetch(new URL('./pdf-assets.bin', import.meta.url))
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Cannot load PDF resources (HTTP ${response.status}).`)
        }
        return response.arrayBuffer()
      })
      .then((data) => unzipSync(new Uint8Array(data)))
      .catch((error) => {
        resources = undefined
        throw error
      })
    const file = name ? `${name}.bcmap` : filename
    const bytes = (await resources)[file]
    if (!(bytes instanceof Uint8Array)) {
      throw new Error(`Missing PDF resource: ${file}`)
    }
    return name ? { cMapData: bytes, isCompressed: true } : bytes
  }
}
