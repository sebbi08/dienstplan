import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { childDocuments } from '../../server/db/schema'
import { withoutImageMetadata } from '../../server/lib/imageMetadata'
import { uploadDocument } from '../../server/services/childDocuments'
import { addChild, addUser, asChildViewer, createTestDb, documentTypeId } from '../helpers/fixtures'

const latin = (text: string) => Buffer.from(text, 'latin1')

function segment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xFF, marker, 0, 0])
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}

/** A TIFF block (little endian like most phones) with orientation, a camera make and a GPS IFD with a position. */
function exifTiff(orientation: number): Buffer {
  const tiff = Buffer.alloc(120)
  tiff.write('II', 0, 'latin1')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4)
  tiff.writeUInt16LE(3, 8)
  // Make (ASCII, offset 60)
  tiff.writeUInt16LE(0x010F, 10); tiff.writeUInt16LE(2, 12); tiff.writeUInt32LE(8, 14); tiff.writeUInt32LE(60, 18)
  // Orientation (SHORT)
  tiff.writeUInt16LE(0x0112, 22); tiff.writeUInt16LE(3, 24); tiff.writeUInt32LE(1, 26); tiff.writeUInt16LE(orientation, 30)
  // GPS IFD pointer (offset 70)
  tiff.writeUInt16LE(0x8825, 34); tiff.writeUInt16LE(4, 36); tiff.writeUInt32LE(1, 38); tiff.writeUInt32LE(70, 42)
  tiff.writeUInt32LE(0, 46)
  tiff.write('PhoneCo\0', 60, 'latin1')
  // GPS IFD: GPSLatitudeRef 'N' + a marker text the test looks for
  tiff.writeUInt16LE(1, 70)
  tiff.writeUInt16LE(0x0001, 72); tiff.writeUInt16LE(2, 74); tiff.writeUInt32LE(2, 76); tiff.write('N\0', 80, 'latin1')
  tiff.writeUInt32LE(0, 84)
  tiff.write('GPS-52.5200N-13.4050E', 90, 'latin1')
  return tiff
}

const SCAN = Buffer.concat([
  segment(0xDA, Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3F, 0x00])),
  // Coded data with byte stuffing (FF 00) and a restart marker (FF D0).
  Buffer.from([0x12, 0x34, 0xFF, 0x00, 0x56, 0xFF, 0xD0, 0x78, 0x9A, 0xFF, 0x00, 0xBC]),
  Buffer.from([0xFF, 0xD9]),
])
const DQT = segment(0xDB, Buffer.alloc(65, 1))
const SOF = segment(0xC0, Buffer.from([0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00]))
const DHT = segment(0xC4, Buffer.alloc(20, 2))
const JFIF = segment(0xE0, Buffer.concat([latin('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0])]))
const ICC = segment(0xE2, Buffer.concat([latin('ICC_PROFILE\0'), Buffer.from([1, 1]), latin('colour profile')]))

function photo(orientation = 6, options: { trailer?: boolean; jfif?: boolean } = {}): Buffer {
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    ...(options.jfif === false ? [] : [JFIF]),
    segment(0xE1, Buffer.concat([latin('Exif\0\0'), exifTiff(orientation)])),
    segment(0xE1, latin('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS-52.5200N-13.4050E Max Mustermann</x:xmpmeta>')),
    ICC,
    segment(0xE2, latin('MPF\0 preview index')),
    segment(0xED, latin('Photoshop 3.0\08BIM author Max Mustermann')),
    segment(0xFE, latin('comment Max Mustermann')),
    DQT, SOF, DHT, SCAN,
    // A preview image appended after EOI, with its own Exif and GPS.
    ...(options.trailer === false ? [] : [Buffer.from([0xFF, 0xD8]), segment(0xE1, Buffer.concat([latin('Exif\0\0'), exifTiff(1)])), SCAN]),
  ])
}

/** The bytes from the first SOS up to and including EOI. */
function scanOf(jpeg: Buffer): Buffer {
  const start = jpeg.indexOf(Buffer.from([0xFF, 0xDA]))
  return jpeg.subarray(start, jpeg.indexOf(Buffer.from([0xFF, 0xD9]), start) + 2)
}

/** The orientation in the stripped file's Exif block (written big endian). */
function orientationOf(jpeg: Buffer): number | null {
  const at = jpeg.indexOf(latin('Exif\0\0'))
  if (at < 0) return null
  const tiff = jpeg.subarray(at + 6)
  expect(tiff.toString('latin1', 0, 2)).toBe('MM')
  expect(tiff.readUInt16BE(8)).toBe(1)
  expect(tiff.readUInt16BE(10)).toBe(0x0112)
  return tiff.readUInt16BE(18)
}

describe('withoutImageMetadata (JPEG)', () => {
  it('removes GPS, camera, XMP, IPTC, comments, MPF and the appended preview', () => {
    const original = photo()
    const stripped = withoutImageMetadata(original, 'image/jpeg')
    for (const text of ['GPS-52.5200N', 'PhoneCo', 'Max Mustermann', 'xmpmeta', 'Photoshop', 'MPF\0']) {
      expect(original.includes(latin(text))).toBe(true)
      expect(stripped.includes(latin(text))).toBe(false)
    }
    expect(stripped.length).toBeLessThan(original.length)
  })

  it('keeps the picture data byte for byte and ends at EOI', () => {
    const original = photo()
    const stripped = withoutImageMetadata(original, 'image/jpeg')
    expect(scanOf(stripped).equals(scanOf(original))).toBe(true)
    expect(stripped.subarray(-SCAN.length).equals(SCAN)).toBe(true)
    for (const kept of [DQT, SOF, DHT, ICC]) expect(stripped.includes(kept)).toBe(true)
  })

  it('keeps SOI and JFIF first and the orientation in a minimal Exif block', () => {
    const stripped = withoutImageMetadata(photo(6), 'image/jpeg')
    expect(stripped.subarray(0, 2).equals(Buffer.from([0xFF, 0xD8]))).toBe(true)
    expect(stripped.subarray(2, 2 + JFIF.length).equals(JFIF)).toBe(true)
    expect(stripped[2 + JFIF.length]).toBe(0xFF)
    expect(stripped[3 + JFIF.length]).toBe(0xE1)
    expect(orientationOf(stripped)).toBe(6)
    expect(orientationOf(withoutImageMetadata(photo(8, { jfif: false }), 'image/jpeg'))).toBe(8)
    expect(withoutImageMetadata(photo(8, { jfif: false }), 'image/jpeg')[3]).toBe(0xE1)
  })

  it('writes no Exif block for the normal orientation', () => {
    const stripped = withoutImageMetadata(photo(1, { trailer: false }), 'image/jpeg')
    expect(stripped.includes(latin('Exif'))).toBe(false)
    expect(stripped).toEqual(Buffer.concat([Buffer.from([0xFF, 0xD8]), JFIF, ICC, DQT, SOF, DHT, SCAN]))
  })

  it('is stable: stripping twice changes nothing more', () => {
    const once = withoutImageMetadata(photo(3), 'image/jpeg')
    expect(withoutImageMetadata(once, 'image/jpeg').equals(once)).toBe(true)
  })

  it('drops metadata segments between the scans of a progressive picture', () => {
    const second = segment(0xDA, Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]))
    const progressive = Buffer.concat([
      Buffer.from([0xFF, 0xD8]), DQT, SOF, DHT,
      SCAN.subarray(0, -2), segment(0xFE, latin('GPS-52.5200N')), DHT, second, Buffer.from([0x11, 0x22, 0xFF, 0xD9]),
    ])
    const stripped = withoutImageMetadata(progressive, 'image/jpeg')
    expect(stripped.includes(latin('GPS'))).toBe(false)
    expect(stripped).toEqual(Buffer.concat([
      Buffer.from([0xFF, 0xD8]), DQT, SOF, DHT, SCAN.subarray(0, -2), DHT, second, Buffer.from([0x11, 0x22, 0xFF, 0xD9]),
    ]))
  })

  it('skips garbage and zero bytes between two segments, as libjpeg does: the GPS still goes', () => {
    const clean = photo(6, { trailer: false })
    const at = 2 + JFIF.length
    const padded = Buffer.concat([clean.subarray(0, at), Buffer.from([0x00, 0x00, 0x13, 0x37]), clean.subarray(at)])
    const stripped = withoutImageMetadata(padded, 'image/jpeg')
    expect(stripped.includes(latin('GPS-52.5200N'))).toBe(false)
    expect(stripped.equals(withoutImageMetadata(clean, 'image/jpeg'))).toBe(true)
  })

  it('reads the orientation also from an „Exif\\0\\xFF“ block', () => {
    const odd = Buffer.concat([
      Buffer.from([0xFF, 0xD8]), JFIF, segment(0xE1, Buffer.concat([latin('Exif\0\xFF'), exifTiff(6)])), DQT, SOF, DHT, SCAN,
    ])
    const stripped = withoutImageMetadata(odd, 'image/jpeg')
    expect(stripped.includes(latin('GPS-52.5200N'))).toBe(false)
    expect(orientationOf(stripped)).toBe(6)
  })

  it('drops fill bytes behind a metadata segment between scans; a restart marker there leaves the file unchanged', () => {
    const second = segment(0xDA, Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]))
    const head = Buffer.concat([Buffer.from([0xFF, 0xD8]), DQT, SOF, DHT, SCAN.subarray(0, -2)])
    const filled = Buffer.concat([head, segment(0xFE, latin('GPS-52.5200N')), Buffer.from([0xFF, 0xFF]), DHT, second, Buffer.from([0x11, 0xFF, 0xD9])])
    expect(withoutImageMetadata(filled, 'image/jpeg')).toEqual(Buffer.concat([head, DHT, second, Buffer.from([0x11, 0xFF, 0xD9])]))
    const restart = Buffer.concat([head, segment(0xFE, latin('GPS-52.5200N')), Buffer.from([0xFF, 0xD1, 0x11, 0xFF, 0xD9])])
    expect(withoutImageMetadata(restart, 'image/jpeg')).toBe(restart)
  })

  it('leaves a file it cannot read unchanged', () => {
    for (const broken of [
      Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]),
      Buffer.from([0xFF, 0xD8, 0xFF, 0xE1, 0xFF, 0xFF, 0x00]),
      Buffer.concat([Buffer.from([0xFF, 0xD8]), JFIF, Buffer.from([0x00, 0x01])]),
    ]) {
      expect(withoutImageMetadata(broken, 'image/jpeg')).toBe(broken)
    }
  })

  it('leaves PDFs alone', () => {
    const pdf = latin('%PDF-1.7\n/Author (Max Mustermann)')
    expect(withoutImageMetadata(pdf, 'application/pdf')).toBe(pdf)
  })
})

function chunk(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(payload.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), payload])) >>> 0, 0)
  return Buffer.concat([head, payload, crc])
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
const IHDR = chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]))
const IDAT = chunk('IDAT', Buffer.from([0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00]))
const IEND = chunk('IEND', Buffer.alloc(0))

describe('withoutImageMetadata (PNG)', () => {
  const png = Buffer.concat([
    PNG_SIGNATURE, IHDR,
    chunk('tEXt', latin('Author\0Max Mustermann')),
    chunk('iTXt', latin('XML:com.adobe.xmp\0\0\0\0\0GPS-52.5200N')),
    chunk('zTXt', latin('Comment\0\0xx')),
    chunk('eXIf', exifTiff(6)),
    IDAT, IEND,
  ])

  it('removes text and Exif chunks and keeps the picture chunks unchanged', () => {
    const stripped = withoutImageMetadata(png, 'image/png')
    for (const text of ['Max Mustermann', 'GPS-52.5200N', 'PhoneCo', 'tEXt', 'iTXt', 'zTXt']) {
      expect(stripped.includes(latin(text))).toBe(false)
    }
    expect(stripped.includes(IHDR)).toBe(true)
    expect(stripped.includes(IDAT)).toBe(true)
    expect(stripped.subarray(-IEND.length).equals(IEND)).toBe(true)
  })

  it('keeps the orientation as a minimal eXIf chunk with a valid checksum', () => {
    const stripped = withoutImageMetadata(png, 'image/png')
    const at = stripped.indexOf(latin('eXIf'))
    expect(at).toBeGreaterThan(0)
    const length = stripped.readUInt32BE(at - 4)
    const body = stripped.subarray(at, at + 4 + length)
    expect(stripped.readUInt32BE(at + 4 + length)).toBe(crc32(body) >>> 0)
    expect(stripped.readUInt16BE(at + 4 + 18)).toBe(6)
  })

  it('leaves a PNG without metadata as it was', () => {
    const plain = Buffer.concat([PNG_SIGNATURE, IHDR, IDAT, IEND])
    expect(withoutImageMetadata(plain, 'image/png').equals(plain)).toBe(true)
  })

  it('leaves a cut-off PNG unchanged', () => {
    const cut = Buffer.concat([PNG_SIGNATURE, IHDR, IDAT.subarray(0, 6)])
    expect(withoutImageMetadata(cut, 'image/png')).toBe(cut)
  })
})

describe('every upload that stores pictures strips their metadata', () => {
  it('stores a child document photo without GPS and with the same picture data', () => {
    const db = createTestDb()
    const admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    const childId = addChild(db, 1)
    const original = photo(6)
    const id = uploadDocument(db, admin, 1, childId, {
      typeId: documentTypeId(db, 1, 'Sonstiges'), title: 'Foto', documentDate: '2026-12-01', confidential: false,
    }, { data: original, filename: 'foto.jpg' }, '2026-12-15', new Date('2026-12-15T09:00:00.000Z'))
    const row = db.select().from(childDocuments).where(eq(childDocuments.id, id)).get()!
    expect(row.mimeType).toBe('image/jpeg')
    expect(row.data.includes(latin('GPS-52.5200N'))).toBe(false)
    expect(row.size).toBe(row.data.length)
    expect(scanOf(row.data).equals(scanOf(original))).toBe(true)
    expect(orientationOf(row.data)).toBe(6)
  })

  /** Every service file under server/: a check of an upload accepting pictures must be storedDocumentFile. */
  function serverFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? serverFiles(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : [])
  }

  it('checks every other upload as PDF only', () => {
    const pictureChecks: string[] = []
    for (const file of serverFiles('server')) {
      if (file.replace(/\\/g, '/').endsWith('lib/fileSignature.ts')) continue
      const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
      for (const match of source.matchAll(/checkedDocumentFile\(([^)]*)\)/g)) {
        if (!match[1]!.includes("['application/pdf']")) pictureChecks.push(`${file}: ${match[0]}`)
      }
    }
    expect(pictureChecks).toEqual([])
  })

  it('uses storedDocumentFile in the seven services that accept pictures', () => {
    for (const name of ['accidents', 'cashReceipts', 'childDocuments', 'employeeDocuments', 'ifsg', 'ifsgLocal', 'visits']) {
      const source = readFileSync(`server/services/${name}.ts`, 'utf8')
      expect(source, name).toContain('storedDocumentFile(file.data)')
    }
  })
})
