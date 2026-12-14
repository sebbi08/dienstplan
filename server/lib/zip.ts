import { crc32, deflateRawSync } from 'node:zlib'

/**
 * A small ZIP writer (PKWARE APPNOTE 6.3, no ZIP64) for downloads made on request – the Datenauskunft
 * (server/services/dataExport.ts). It takes the entries one at a time from an (async) iterable and yields the archive
 * as chunks, so a caller can stream it (`Readable.from`) while only one entry is in memory: the entry's bytes are
 * needed whole for its CRC-32 and sizes, which then stand in the local header (no data descriptor). Names are UTF-8
 * (flag bit 11; Windows, macOS and Linux show umlauts). Text compresses with deflate; files that are compressed already
 * (PDF, JPEG, PNG) are stored as they are (`compress: false`), and deflate is dropped whenever it would not save
 * anything. Without ZIP64 an archive holds at most 65 535 entries and 4 GiB: beyond that it fails ('zip_too_large')
 * instead of writing a broken file.
 */
export interface ZipInput {
  /** The path inside the archive, with `/` between folders. */
  name: string
  data: Buffer
  /** Deflate the bytes (default yes). */
  compress?: boolean
}

const LIMIT_32 = 0xFFFFFFFF
const LIMIT_16 = 0xFFFF
/** General purpose flag bit 11: the name is UTF-8. */
const UTF8 = 0x0800

/** The moment as MS-DOS date and time (local time, 2-second steps; the format cannot hold years before 1980). */
function dosDateTime(at: Date): { date: number; time: number } {
  const year = Math.max(1980, at.getFullYear())
  return {
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
  }
}

/** Whether `name` is a safe relative path: no empty part, no `.`/`..`, no backslash, no leading slash. */
export function isSafeZipName(name: string): boolean {
  if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0')) return false
  return name.split('/').every(part => part !== '' && part !== '.' && part !== '..')
}

/** Yields the ZIP archive of `entries`, chunk by chunk; `at` is the modification time of every entry. */
export async function* zipStream(entries: Iterable<ZipInput> | AsyncIterable<ZipInput>, at: Date = new Date()): AsyncGenerator<Buffer> {
  const { date, time } = dosDateTime(at)
  const central: Buffer[] = []
  const names = new Set<string>()
  let offset = 0
  let count = 0
  for await (const entry of entries) {
    if (!isSafeZipName(entry.name)) throw new Error(`zip_invalid_name: ${entry.name}`)
    if (names.has(entry.name)) throw new Error(`zip_duplicate_name: ${entry.name}`)
    names.add(entry.name)
    const name = Buffer.from(entry.name, 'utf8')
    const checksum = crc32(entry.data) >>> 0
    let body = entry.data
    let method = 0
    if (entry.compress !== false && entry.data.length > 0) {
      const deflated = deflateRawSync(entry.data)
      if (deflated.length < entry.data.length) {
        body = deflated
        method = 8
      }
    }
    if (offset + 30 + name.length + body.length > LIMIT_32 || count + 1 > LIMIT_16 || entry.data.length > LIMIT_32) {
      throw new Error('zip_too_large')
    }
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed: 2.0 (deflate)
    local.writeUInt16LE(UTF8, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)

    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4) // version made by: 2.0, MS-DOS attributes
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(UTF8, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt16LE(time, 12)
    header.writeUInt16LE(date, 14)
    header.writeUInt32LE(checksum, 16)
    header.writeUInt32LE(body.length, 20)
    header.writeUInt32LE(entry.data.length, 24)
    header.writeUInt16LE(name.length, 28)
    // extra field length, comment length, disk number, internal and external attributes stay 0
    header.writeUInt32LE(offset, 42)
    central.push(header, name)

    yield Buffer.concat([local, name])
    yield body
    offset += 30 + name.length + body.length
    count += 1
  }
  const directory = Buffer.concat(central)
  if (offset + directory.length > LIMIT_32) throw new Error('zip_too_large')
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  yield directory
  yield end
}
