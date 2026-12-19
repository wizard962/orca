import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync } from 'fflate'
import { verify } from '../verify.mjs'
import { format, boundedArchive, limits } from './archive.mjs'
import { read, write, utils } from 'xlsx'
verify(import.meta.url)
test('archive limits count actual expanded bytes even if the header lies', () => {
  const zip = zipSync({ a: new Uint8Array(10000), b: new Uint8Array(12) })
  new DataView(zip.buffer).setUint32(22, 1, true)
  assert.throws(
    () => boundedArchive(zip.buffer, { ...limits, maxEntries: 1 }),
    /many archive entries/
  )
  assert.throws(
    () => boundedArchive(zip.buffer, { ...limits, maxEntryUncompressedBytes: 9999 }),
    /entry too large/
  )
  assert.throws(
    () => boundedArchive(zip.buffer, { ...limits, maxTotalUncompressedBytes: 10011 }),
    /archive too large/
  )
  assert.equal(unzipSync(new Uint8Array(boundedArchive(zip.buffer))).a.length, 10000)
})
test('dispatch document types and round-trip five spreadsheet containers', () => {
  for (const name of ['pdf', 'docx', 'pptx']) {
    assert.equal(format(name), name)
  }
  assert.throws(() => format('ppt'), /Unsupported/)
  const workbook = utils.book_new()
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['Vetta']]), 'Report')
  for (const bookType of ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods']) {
    assert.equal(format(bookType), 'sheet')
    const bytes = write(workbook, { type: 'array', bookType, compression: true })
    const parsed = read(bookType === 'xls' ? bytes : boundedArchive(bytes), { type: 'array' })
    assert.equal(parsed.Sheets.Report.A1.v, 'Vetta')
  }
})

// Move the last local header's CRC and sizes after its payload, without a signature.
function unsignedDescriptor(files) {
  const zip = Buffer.from(zipSync(files))
  const end = zip.length - 22
  const directory = zip.readUInt32LE(end + 16)
  let last = directory
  for (let i = 1; i < Object.keys(files).length; i++) {
    last +=
      46 + zip.readUInt16LE(last + 28) + zip.readUInt16LE(last + 30) + zip.readUInt16LE(last + 32)
  }
  const local = zip.readUInt32LE(last + 42)
  const descriptor = Buffer.from(zip.subarray(local + 14, local + 26))
  zip.fill(0, local + 14, local + 26)
  zip[local + 6] |= 8
  zip[last + 8] |= 8
  zip.writeUInt32LE(directory + 12, end + 16)
  return Uint8Array.from(
    Buffer.concat([zip.subarray(0, directory), descriptor, zip.subarray(directory)])
  ).buffer
}

test('deflated last entry with an unsigned 12-byte data descriptor is not truncated', () => {
  const input = unsignedDescriptor({ 'word/document.xml': Buffer.from('This is the last entry.') })
  const output = unzipSync(new Uint8Array(boundedArchive(input)))
  assert.equal(new TextDecoder().decode(output['word/document.xml']), 'This is the last entry.')
})

test('DOCX relationships resolve a non-default document part through repacking and rendering', async () => {
  const { JSDOM } = await import('jsdom')
  const { renderAsync } = await import('docx-preview')
  const { window } = new JSDOM('')
  const { document, DOMParser, Node, XMLSerializer } = window
  Object.assign(globalThis, { window, document, DOMParser, Node, XMLSerializer })
  try {
    const bytes = unsignedDescriptor({
      '[Content_Types].xml':
        Buffer.from(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Override PartName="/word/report.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      </Types>`),
      '_rels/.rels':
        Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/report.xml"/>
      </Relationships>`),
      'word/report.xml':
        Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body><w:p><w:r><w:t>Orca report</w:t></w:r></w:p></w:body>
      </w:document>`)
    })
    await renderAsync(boundedArchive(bytes), document.body, document.head, {
      renderAltChunks: false,
      useBase64URL: true
    })
    assert.equal(document.body.querySelector('p').textContent, 'Orca report')
  } finally {
    window.close()
    for (const key of ['window', 'document', 'DOMParser', 'Node', 'XMLSerializer']) {
      delete globalThis[key]
    }
  }
})

test('ZIP64 locator, directory and entry extra fields resolve exact stored data', () => {
  const zip = Buffer.from(zipSync({ report: Buffer.from('ZIP64') }, { level: 0 }))
  const end = zip.subarray(-22)
  const start = end.readUInt32LE(16)
  const entry = zip.subarray(start, -22)
  const extra = Buffer.alloc(28)
  extra.writeUInt16LE(1)
  extra.writeUInt16LE(24, 2)
  extra.writeBigUInt64LE(5n, 4)
  extra.writeBigUInt64LE(5n, 12)
  entry.writeUInt16LE(45, 6)
  entry.fill(255, 20, 28)
  entry.fill(255, 42, 46)
  entry.writeUInt16LE(extra.length, 30)
  const record = Buffer.alloc(56)
  record.writeUInt32LE(0x06064b50)
  record.writeBigUInt64LE(44n, 4)
  record.writeUInt16LE(45, 14)
  record.writeBigUInt64LE(1n, 24)
  record.writeBigUInt64LE(1n, 32)
  record.writeBigUInt64LE(BigInt(entry.length + extra.length), 40)
  record.writeBigUInt64LE(BigInt(start), 48)
  const locator = Buffer.alloc(20)
  locator.writeUInt32LE(0x07064b50)
  locator.writeBigUInt64LE(BigInt(start + entry.length + extra.length), 8)
  locator.writeUInt32LE(1, 16)
  end.fill(255, 8, 20)
  const input = Buffer.concat([zip.subarray(0, start), entry, extra, record, locator, end])
  const output = unzipSync(new Uint8Array(boundedArchive(input)))
  assert.equal(new TextDecoder().decode(output.report), 'ZIP64')
})

test('reject unsafe path segments and duplicate directory entries before repacking', () => {
  for (const name of ['../report', 'word/__proto__/x', 'word/constructor', 'C:/file']) {
    assert.throws(
      () => boundedArchive(zipSync({ [name]: new Uint8Array(1) })),
      /Invalid archive path/
    )
  }
  const zip = Buffer.from(zipSync({ first: new Uint8Array(1), other: new Uint8Array(1) }))
  const duplicate = Buffer.from(zip.toString('latin1').replaceAll('other', 'first'), 'latin1')
  assert.throws(() => boundedArchive(duplicate), /Invalid archive path/)
})
