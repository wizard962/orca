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
  for (const name of ['pdf', 'docx', 'pptx']) assert.equal(format(name), name)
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
