import { crc32 } from 'node:zlib'

/**
 * Removes the metadata of an uploaded photo without decoding it: GPS position, camera, times, names, thumbnails (Exif,
 * XMP, IPTC/Photoshop, comments, MPF preview images). The picture data stays byte for byte the same. Only the
 * orientation is kept (a new, minimal Exif block with that one entry), so a photo of the tablet camera is not shown on
 * its side. Stray bytes between two segments are skipped (as libjpeg does). A file the parser does not understand
 * stays as it is, metadata included (it already passed the signature check; better than a broken picture).
 */
export function withoutImageMetadata(data: Buffer, mime: string): Buffer {
  try {
    if (mime === 'image/jpeg') return strippedJpeg(data) ?? data
    if (mime === 'image/png') return strippedPng(data) ?? data
  }
  catch {
    // A broken file is stored unchanged, as before.
  }
  return data
}

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1')
/** „Exif\0“ and a pad byte: 0 as the standard says, 0xFF as a few encoders write it. */
const isExif = (payload: Buffer) => startsWith(payload, 'Exif\0') && (payload[5] === 0x00 || payload[5] === 0xFF)
const ORIENTATION_TAG = 0x0112

/** The orientation (1–8) in a TIFF block (Exif payload), or null without a valid one. */
function tiffOrientation(tiff: Buffer): number | null {
  if (tiff.length < 8) return null
  const order = tiff.toString('latin1', 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const little = order === 'II'
  const u16 = (at: number) => little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)
  const u32 = (at: number) => little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at)
  if (u16(2) !== 42) return null
  const ifd = u32(4)
  if (ifd + 2 > tiff.length) return null
  const count = u16(ifd)
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12
    if (entry + 12 > tiff.length) return null
    if (u16(entry) !== ORIENTATION_TAG) continue
    if (u16(entry + 2) !== 3) return null
    const value = u16(entry + 8)
    return value >= 1 && value <= 8 ? value : null
  }
  return null
}

/** A TIFF block holding nothing but the orientation (big endian, one IFD with one entry). */
function orientationTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(26)
  tiff.write('MM', 0, 'latin1')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(1, 8)
  tiff.writeUInt16BE(ORIENTATION_TAG, 10)
  tiff.writeUInt16BE(3, 12)
  tiff.writeUInt32BE(1, 14)
  tiff.writeUInt16BE(orientation, 18)
  // 20–21 padding of the value, 22–25 no next IFD.
  return tiff
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xFF, marker, 0, 0])
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}

const startsWith = (payload: Buffer, text: string) => payload.subarray(0, text.length).toString('latin1') === text

/**
 * Whether a JPEG segment before the picture data is kept: all coding segments, the JFIF header (APP0), the colour
 * profile (APP2 ICC_PROFILE) and Adobe's colour transform (APP14). Every other APPn and comments go.
 */
function keptJpegSegment(marker: number, payload: Buffer): boolean {
  if (marker === 0xFE) return false
  if (marker < 0xE0 || marker > 0xEF) return true
  if (marker === 0xE0) return startsWith(payload, 'JFIF\0')
  if (marker === 0xE2) return startsWith(payload, 'ICC_PROFILE\0')
  if (marker === 0xEE) return startsWith(payload, 'Adobe')
  return false
}

/** Markers without a length: TEM and RST0–7 (SOI and EOI are handled on their own). */
const standalone = (marker: number) => marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)

function strippedJpeg(data: Buffer): Buffer | null {
  if (data.length < 4 || data[0] !== 0xFF || data[1] !== 0xD8) return null
  const header: Buffer[] = []
  let orientation: number | null = null
  let at = 2
  for (;;) {
    // Bytes between two segments that are no marker (garbage, zero padding) are skipped, as libjpeg does: otherwise
    // such a photo would keep its metadata.
    while (at < data.length && data[at] !== 0xFF) at++
    while (data[at] === 0xFF) at++
    if (at >= data.length) return null
    const marker = data[at]!
    const start = at - 1
    at++
    if (marker === 0x00) continue
    if (standalone(marker)) {
      header.push(Buffer.from([0xFF, marker]))
      continue
    }
    if (marker === 0xD9 || marker === 0xD8) return null
    if (at + 2 > data.length) return null
    const length = data.readUInt16BE(at)
    if (length < 2 || at + length > data.length) return null
    const payload = data.subarray(at + 2, at + length)
    const end = at + length
    if (marker === 0xDA) {
      const scan = jpegScan(data, start)
      if (scan === null) return null
      const kept = orientation !== null && orientation !== 1
        ? [jpegSegment(0xE1, Buffer.concat([EXIF_HEADER, orientationTiff(orientation)]))]
        : []
      // JFIF must stay right behind SOI; the orientation block follows it.
      const jfif = header[0]?.[1] === 0xE0 ? [header.shift()!] : []
      return Buffer.concat([data.subarray(0, 2), ...jfif, ...kept, ...header, ...scan])
    }
    if (marker === 0xE1 && orientation === null && isExif(payload)) {
      orientation = tiffOrientation(payload.subarray(EXIF_HEADER.length))
    }
    if (keptJpegSegment(marker, payload)) header.push(data.subarray(start, end))
    at = end
  }
}

/**
 * The picture data from the first SOS up to EOI: the coded data unchanged, APPn and comment segments between the scans
 * dropped, anything after EOI (appended preview images, trailers) dropped. A file without EOI keeps its rest.
 */
function jpegScan(data: Buffer, sosStart: number): Buffer[] | null {
  const parts: Buffer[] = []
  let chunkStart = sosStart
  let at = sosStart
  for (;;) {
    // `at` points at a segment with a length (SOS, DHT, …): skip it, then the coded data behind it.
    if (at + 4 > data.length) return null
    const length = data.readUInt16BE(at + 2)
    if (length < 2) return null
    at += 2 + length
    for (;;) {
      if (at + 1 >= data.length) {
        parts.push(data.subarray(chunkStart))
        return parts
      }
      if (data[at] !== 0xFF) {
        at++
        continue
      }
      const next = data[at + 1]!
      if (next === 0x00 || next === 0xFF || standalone(next)) {
        at += next === 0xFF ? 1 : 2
        continue
      }
      break
    }
    const marker = data[at + 1]!
    if (marker === 0xD9) {
      parts.push(data.subarray(chunkStart, at + 2))
      return parts
    }
    if (marker === 0xFE || (marker >= 0xE0 && marker <= 0xEF)) {
      if (at + 4 > data.length) return null
      parts.push(data.subarray(chunkStart, at))
      at += 2 + data.readUInt16BE(at + 2)
      // Fill bytes (FF FF …) before the next marker are dropped with the segment.
      while (at + 1 < data.length && data[at] === 0xFF && data[at + 1] === 0xFF) at++
      chunkStart = at
      if (at + 1 >= data.length || data[at] !== 0xFF) {
        parts.push(data.subarray(chunkStart))
        return parts
      }
      // The next segment starts here; the loop above skips it as a segment with a length.
      const following = data[at + 1]!
      if (following === 0xD9) {
        parts.push(data.subarray(chunkStart, at + 2))
        return parts
      }
      // No segment with a length (stuffed byte, restart marker): not understood, the file stays as it is.
      if (following === 0x00 || standalone(following)) return null
      continue
    }
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
/** Text and Exif chunks of a PNG (author, software, comments, times, GPS); eXIf is replaced by the orientation only. */
const PNG_DROPPED = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf'])

function pngChunk(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(payload.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), payload])) >>> 0, 0)
  return Buffer.concat([head, payload, crc])
}

function strippedPng(data: Buffer): Buffer | null {
  if (data.length < 8 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  const parts: Buffer[] = [data.subarray(0, 8)]
  let at = 8
  while (at < data.length) {
    if (at + 12 > data.length) return null
    const length = data.readUInt32BE(at)
    const type = data.toString('latin1', at + 4, at + 8)
    const end = at + 12 + length
    if (end > data.length) return null
    if (type === 'eXIf') {
      const orientation = tiffOrientation(data.subarray(at + 8, at + 8 + length))
      if (orientation !== null && orientation !== 1) parts.push(pngChunk('eXIf', orientationTiff(orientation)))
    }
    else if (!PNG_DROPPED.has(type)) {
      parts.push(data.subarray(at, end))
    }
    at = end
    if (type === 'IEND') return Buffer.concat(parts)
  }
  return null
}
