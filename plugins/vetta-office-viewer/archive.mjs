import { Unzip, UnzipInflate, zipSync } from 'fflate'
const MiB = 1024 * 1024
export const limits = {
  maxEntries: 20000,
  maxEntryUncompressedBytes: 64 * MiB,
  maxTotalUncompressedBytes: 256 * MiB
}
export function format(type) {
  if (['docx', 'pptx', 'pdf'].includes(type)) return type
  if (['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'].includes(type)) return 'sheet'
  throw Error('Unsupported Office format.')
}
// Repack only measured streams so parsers cannot follow a conflicting central directory.
export function boundedArchive(bytes, policy = limits) {
  const files = Object.create(null)
  let count = 0,
    total = 0
  const reader = new Unzip((file) => {
    if (++count > policy.maxEntries) throw Error('Too many archive entries.')
    if (
      /(^\/|\\|(^|\/)\.\.?(\/|$)|\0)/.test(file.name) ||
      file.name in files ||
      file.name in Object.prototype
    )
      throw Error('Invalid archive path.')
    const chunks = []
    let size = 0
    file.ondata = (error, chunk, final) => {
      if (error) throw error
      size += chunk.length
      total += chunk.length
      if (size > policy.maxEntryUncompressedBytes) throw Error('Archive entry too large.')
      if (total > policy.maxTotalUncompressedBytes) throw Error('Expanded archive too large.')
      chunks.push(chunk)
      if (final) {
        const data = new Uint8Array(size)
        let offset = 0
        for (const part of chunks) {
          data.set(part, offset)
          offset += part.length
        }
        files[file.name] = data
      }
    }
    file.start()
  })
  reader.register(UnzipInflate)
  const input = new Uint8Array(bytes)
  for (let i = 0; i < input.length; i += 4096)
    reader.push(input.subarray(i, i + 4096), i + 4096 >= input.length)
  if (!count || Object.keys(files).length !== count) throw Error('Invalid Office archive.')
  return zipSync(files, { level: 0 }).buffer
}
