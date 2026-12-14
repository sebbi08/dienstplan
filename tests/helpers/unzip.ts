import { crc32, inflateRawSync } from 'node:zlib'

/**
 * Reads a ZIP back for the tests (independent of server/lib/zip.ts): the central directory from the end record, each
 * local header, the data inflated or stored, and the CRC-32 and sizes checked against both headers. Throws on anything
 * a ZIP reader would refuse.
 */
export function unzip(zip: Buffer): Map<string, Buffer> {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (endAt < 0 || endAt + 22 > zip.length) throw new Error('no end of central directory')
  const count = zip.readUInt16LE(endAt + 10)
  const directorySize = zip.readUInt32LE(endAt + 12)
  const directoryAt = zip.readUInt32LE(endAt + 16)
  if (directoryAt + directorySize !== endAt) throw new Error('central directory does not end at the end record')
  const files = new Map<string, Buffer>()
  let at = directoryAt
  for (let index = 0; index < count; index++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`bad central header ${index}`)
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const crc = zip.readUInt32LE(at + 16)
    const compressed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const localAt = zip.readUInt32LE(at + 42)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString((flags & 0x0800) ? 'utf8' : 'latin1')
    at += 46 + nameLength + extraLength + commentLength

    if (zip.readUInt32LE(localAt) !== 0x04034b50) throw new Error(`bad local header ${name}`)
    if (zip.readUInt32LE(localAt + 14) !== crc || zip.readUInt32LE(localAt + 18) !== compressed || zip.readUInt32LE(localAt + 22) !== size) {
      throw new Error(`local and central header differ for ${name}`)
    }
    const dataAt = localAt + 30 + zip.readUInt16LE(localAt + 26) + zip.readUInt16LE(localAt + 28)
    const raw = zip.subarray(dataAt, dataAt + compressed)
    const data = method === 8 ? inflateRawSync(raw) : method === 0 ? Buffer.from(raw) : null
    if (!data) throw new Error(`unknown method ${method} for ${name}`)
    if (data.length !== size) throw new Error(`size differs for ${name}`)
    if ((crc32(data) >>> 0) !== crc) throw new Error(`CRC differs for ${name}`)
    if (files.has(name)) throw new Error(`duplicate ${name}`)
    files.set(name, data)
  }
  return files
}

/** Collects an async iterable of chunks (the stream of the route or the service). */
export async function collect(chunks: AsyncIterable<Buffer | Uint8Array | string>): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const chunk of chunks) parts.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk))
  return Buffer.concat(parts)
}
