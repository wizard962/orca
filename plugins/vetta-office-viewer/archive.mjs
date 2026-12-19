import { Inflate, zipSync } from 'fflate'
const MiB = 1024 * 1024
export const limits = {
  maxEntries: 20000,
  maxEntryUncompressedBytes: 64 * MiB,
  maxTotalUncompressedBytes: 256 * MiB
}
export function format(type) {
  if (['docx', 'pptx', 'pdf'].includes(type)) {
    return type
  }
  if (['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'].includes(type)) {
    return 'sheet'
  }
  throw new Error('Unsupported Office format.')
}

function check(valid) {
  if (!valid) {
    throw new Error('Invalid Office archive.')
  }
}

function directory(view) {
  const u16 = (offset) => view.getUint16(offset, true)
  const u32 = (offset) => view.getUint32(offset, true)
  const u64 = (offset) => {
    const value = Number(view.getBigUint64(offset, true))
    check(Number.isSafeInteger(value))
    return value
  }
  const last = view.byteLength - 22
  let end = last
  while (
    end >= Math.max(0, last - 65535) &&
    (u32(end) !== 0x06054b50 || end + u16(end + 20) !== last)
  ) {
    end--
  }
  check(end >= Math.max(0, last - 65535) && !u32(end + 4) && u16(end + 8) === u16(end + 10))
  let count = u16(end + 10),
    size = u32(end + 12),
    start = u32(end + 16)
  const locator = end - 20
  if (locator >= 0 && u32(locator) === 0x07064b50) {
    check(!u32(locator + 4) && u32(locator + 16) === 1)
    end = u64(locator + 8)
    check(end + 56 <= locator && u32(end) === 0x06064b50 && end + 12 + u64(end + 4) === locator)
    check(!u32(end + 16) && !u32(end + 20) && u64(end + 24) === u64(end + 32))
    count = u64(end + 32)
    size = u64(end + 40)
    start = u64(end + 48)
  }
  check(count > 0 && start + size === end)
  return { start, end, count, u16, u32, u64 }
}

// ZIP64 extra fields follow sentinel values in header order, not a fixed layout.
function entryLocation(dir, pos, extra, end) {
  const { u16, u32, u64 } = dir
  let length = u32(pos + 20),
    offset = u32(pos + 42)
  const disk = u16(pos + 34)
  if (length !== 0xffffffff && offset !== 0xffffffff && disk !== 0xffff) {
    check(disk === 0)
    return { length, offset }
  }
  while (extra + 4 <= end) {
    const tag = u16(extra),
      next = extra + 4 + u16(extra + 2)
    check(next <= end)
    if (tag === 1) {
      let cursor = extra + 4
      if (u32(pos + 24) === 0xffffffff) {
        cursor += 8
      }
      if (length === 0xffffffff) {
        length = u64(cursor)
        cursor += 8
      }
      if (offset === 0xffffffff) {
        offset = u64(cursor)
        cursor += 8
      }
      if (disk === 0xffff) {
        check(u32(cursor) === 0)
        cursor += 4
      } else {
        check(disk === 0)
      }
      check(cursor <= next)
      return { length, offset }
    }
    extra = next
  }
  throw new Error('Missing ZIP64 entry metadata.')
}

function entries(input, policy) {
  const dir = directory(new DataView(input.buffer, input.byteOffset, input.byteLength))
  const { u16, u32, start, end, count } = dir
  if (count > policy.maxEntries) {
    throw new Error('Too many archive entries.')
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const files = new Map()
  let pos = start
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50)
    const method = u16(pos + 10),
      flags = u16(pos + 8)
    check(!(flags & 1) && (method === 0 || method === 8))
    const nameEnd = pos + 46 + u16(pos + 28),
      extraEnd = nameEnd + u16(pos + 30)
    const next = extraEnd + u16(pos + 32)
    check(next <= end)
    const name = decoder.decode(input.subarray(pos + 46, nameEnd))
    const path = name.endsWith('/') ? name.slice(0, -1) : name
    if (
      /[:\\\0]/.test(name) ||
      path
        .split('/')
        .some((part) => !part || part === '.' || part === '..' || part in Object.prototype) ||
      files.has(name)
    ) {
      throw new Error('Invalid archive path.')
    }
    const { offset, length } = entryLocation(dir, pos, nameEnd, extraEnd)
    check(
      offset + 30 <= start &&
        u32(offset) === 0x04034b50 &&
        u16(offset + 8) === method &&
        u16(offset + 6) === flags
    )
    const localNameEnd = offset + 30 + u16(offset + 26)
    const data = localNameEnd + u16(offset + 28)
    check(
      data + length <= start && decoder.decode(input.subarray(offset + 30, localNameEnd)) === name
    )
    files.set(name, { method, compressed: input.subarray(data, data + length) })
    pos = next
  }
  check(pos === end)
  return files
}

export function boundedArchive(bytes, policy = limits) {
  const files = Object.create(null)
  let total = 0
  for (const [name, { method, compressed }] of entries(new Uint8Array(bytes), policy)) {
    let size = 0
    const chunks = []
    function accept(chunk) {
      size += chunk.length
      total += chunk.length
      if (size > policy.maxEntryUncompressedBytes) {
        throw new Error('Archive entry too large.')
      }
      if (total > policy.maxTotalUncompressedBytes) {
        throw new Error('Expanded archive too large.')
      }
      chunks.push(chunk)
    }
    if (method === 0) {
      accept(compressed)
      files[name] = compressed
      continue
    }
    check(compressed.length > 0)
    const stream = new Inflate(accept)
    for (let i = 0; i < compressed.length; i += 4096) {
      stream.push(compressed.subarray(i, i + 4096), i + 4096 >= compressed.length)
    }
    const output = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      output.set(chunk, offset)
      offset += chunk.length
    }
    files[name] = output
  }
  return zipSync(files, { level: 0 }).buffer
}
