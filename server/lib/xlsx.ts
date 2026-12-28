import { crc32, inflateRawSync } from 'node:zlib'
import { excelSerialToIso } from '../../shared/domain/childImport'
import { ServiceError } from './errors'

/**
 * A small, defensive reader for the first worksheet of an Excel file (.xlsx, Office Open XML), without a library: the
 * ZIP archive's central directory is read from its end record, only the parts needed are unpacked (node:zlib
 * inflateRaw, each capped), and their XML is read with plain patterns – the workbook (which sheet comes first, the
 * 1904 date system), its relations, the shared strings, the styles (which cells are dates) and the sheet's cells
 * (shared strings, inline strings, numbers, booleans, formula results). The file is untrusted: every size is capped
 * before anything is unpacked (`XlsxLimits`), ZIP64, encryption and unknown compression are refused, the CRC-32 is
 * checked. Errors are ServiceErrors with the codes of „Kinder übernehmen“ (child_import_*).
 */

export interface XlsxLimits {
  maxZipEntries: number
  /** Unpacked bytes of one part. */
  maxEntryBytes: number
  /** Unpacked bytes of all parts read. */
  maxUnpackedBytes: number
  /** Rows with a value (the headings included). */
  maxRows: number
  maxColumns: number
  maxCellChars: number
}

/** A row of the sheet: its number in Excel and its cells by column (A = 0); only rows with a value. */
export interface XlsxRow {
  line: number
  cells: string[]
}

const broken = () => new ServiceError(400, 'child_import_file_broken')
const tooBig = () => new ServiceError(413, 'child_import_too_big')

interface ZipEntry {
  method: number
  flags: number
  crc: number
  compressedSize: number
  size: number
  localOffset: number
}

/** The central directory: the archive's entries by name. */
function zipEntries(zip: Buffer, limits: XlsxLimits): Map<string, ZipEntry> {
  if (zip.length < 22) throw broken()
  // The end record sits in the last 22 bytes plus a comment of at most 65 535.
  const searchFrom = Math.max(0, zip.length - 22 - 0xFFFF)
  let end = -1
  for (let at = zip.length - 22; at >= searchFrom; at--) {
    if (zip.readUInt32LE(at) === 0x06054B50) {
      end = at
      break
    }
  }
  if (end < 0) throw broken()
  const count = zip.readUInt16LE(end + 10)
  const directorySize = zip.readUInt32LE(end + 12)
  const directoryAt = zip.readUInt32LE(end + 16)
  // ZIP64 (markers 0xFFFF / 0xFFFFFFFF): no Excel list of children needs it.
  if (count === 0xFFFF || directorySize === 0xFFFFFFFF || directoryAt === 0xFFFFFFFF) throw tooBig()
  if (count > limits.maxZipEntries) throw tooBig()
  if (directoryAt + directorySize > end) throw broken()
  const entries = new Map<string, ZipEntry>()
  let at = directoryAt
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014B50) throw broken()
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    if (at + 46 + nameLength > end) throw broken()
    const flags = zip.readUInt16LE(at + 8)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString(flags & 0x0800 ? 'utf8' : 'latin1')
    const entry: ZipEntry = {
      flags,
      method: zip.readUInt16LE(at + 10),
      crc: zip.readUInt32LE(at + 16),
      compressedSize: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      localOffset: zip.readUInt32LE(at + 42),
    }
    if (entry.compressedSize === 0xFFFFFFFF || entry.size === 0xFFFFFFFF || entry.localOffset === 0xFFFFFFFF) throw tooBig()
    // The first entry of a name counts (a second one would be a trick).
    if (!entries.has(name)) entries.set(name, entry)
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** Reads parts of the archive, each and all together within the limits. */
class ZipReader {
  private unpacked = 0
  constructor(private readonly zip: Buffer, private readonly entries: Map<string, ZipEntry>, private readonly limits: XlsxLimits) {}

  has(name: string): boolean {
    return this.entries.has(name)
  }

  /** The part as text (UTF-8), null when the archive does not hold it. */
  text(name: string): string | null {
    const entry = this.entries.get(name)
    if (!entry) return null
    // Bit 0: encrypted (a password-protected workbook is no ZIP at all, but a ZIP may still claim it).
    if (entry.flags & 0x0001) throw new ServiceError(400, 'child_import_file_protected')
    if (entry.size > this.limits.maxEntryBytes || this.unpacked + entry.size > this.limits.maxUnpackedBytes) throw tooBig()
    const local = entry.localOffset
    if (local + 30 > this.zip.length || this.zip.readUInt32LE(local) !== 0x04034B50) throw broken()
    const dataAt = local + 30 + this.zip.readUInt16LE(local + 26) + this.zip.readUInt16LE(local + 28)
    if (dataAt + entry.compressedSize > this.zip.length) throw broken()
    const raw = this.zip.subarray(dataAt, dataAt + entry.compressedSize)
    let data: Buffer
    if (entry.method === 0) data = raw
    else if (entry.method === 8) {
      try {
        // Never more than the part may hold, whatever its header claims (a ZIP bomb stops here).
        data = inflateRawSync(raw, { maxOutputLength: Math.min(this.limits.maxEntryBytes, this.limits.maxUnpackedBytes - this.unpacked) + 1 })
      }
      catch (error) {
        if (error instanceof RangeError || (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw tooBig()
        throw broken()
      }
    }
    else throw broken()
    if (data.length !== entry.size || (crc32(data) >>> 0) !== entry.crc) throw broken()
    this.unpacked += data.length
    return data.toString('utf8')
  }
}

// ---- XML ----------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** XML text with its entities and character references resolved. */
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name]!
    const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ''
  })
}

/** The attributes of a start tag (names without their namespace prefix; the first of a name counts). */
function attributes(tag: string): Map<string, string> {
  const result = new Map<string, string>()
  for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = match[1]!.replace(/^.*:/, '')
    if (!result.has(name)) result.set(name, decodeXml(match[2] ?? match[3] ?? ''))
  }
  return result
}

/** The text of a string item (`<si>`, `<is>`): its `<t>` elements, the phonetic runs (`<rPh>`) left out. */
function itemText(xml: string): string {
  const visible = xml.replace(/<(\w+:)?rPh\b[\s\S]*?<\/(\w+:)?rPh>/g, '')
  let text = ''
  for (const match of visible.matchAll(/<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g)) text += match[1] ?? ''
  return decodeXml(text)
}

function sharedStrings(xml: string | null): string[] {
  if (xml === null) return []
  const strings: string[] = []
  for (const match of xml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)) strings.push(itemText(match[1] ?? ''))
  return strings
}

/** Built-in number formats that show a date (the time-only ones 18–21 and 45–47 are no dates). */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58])

/** Whether a format code shows a date: a day or year part outside quotes, escapes and [colour/locale] parts. */
export function isDateFormatCode(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '').toLowerCase()
  return /[dy]/.test(bare) && !/general/.test(bare)
}

/** Per cell style (the `s` index): whether it shows a date, and the zero padding of a format like „00000“ (PLZ). */
interface CellStyle { date: boolean; zeros: number }

function cellStyles(xml: string | null): CellStyle[] {
  if (xml === null) return []
  const codes = new Map<number, string>()
  for (const match of xml.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g)) {
    const attrs = attributes(match[1]!)
    codes.set(Number(attrs.get('numFmtId')), attrs.get('formatCode') ?? '')
  }
  const xfs = /<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/.exec(xml)?.[1] ?? ''
  const styles: CellStyle[] = []
  for (const match of xfs.matchAll(/<(?:\w+:)?xf\b([^>]*?)\/?>/g)) {
    const id = Number(attributes(match[1]!).get('numFmtId') ?? 0)
    const code = codes.get(id)
    styles.push({
      date: code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id),
      zeros: code !== undefined && /^0+$/.test(code) ? code.length : 0,
    })
  }
  return styles
}

/** „AB12“ → column 27 (0-based); -1 without letters. */
function columnOf(reference: string): number {
  const letters = /^[A-Z]{1,3}/.exec(reference.toUpperCase())?.[0]
  if (!letters) return -1
  let column = 0
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64
  return column - 1
}

/** A number as a list means it: no float noise (0.1 + 0.2), no exponent for phone-like integers. */
function numberText(value: number): string {
  if (Number.isInteger(value)) return Math.abs(value) < 1e21 ? value.toFixed(0) : String(value)
  return String(Number(value.toPrecision(15)))
}

/** The path of a relation's target inside the archive (relative to xl/, or absolute from the root). */
function partPath(target: string): string {
  const parts: string[] = target.startsWith('/') ? [] : ['xl']
  for (const part of target.replace(/^\/+/, '').split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}

/** The first worksheet's part and whether the workbook counts dates from 1904. */
function firstSheet(reader: ZipReader): { path: string; date1904: boolean } {
  const workbook = reader.text('xl/workbook.xml')
  if (workbook === null) throw broken()
  const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/.test(workbook)
  const sheet = /<(?:\w+:)?sheet\b([^>]*?)\/?>/.exec(workbook)
  const relationId = sheet ? attributes(sheet[1]!).get('id') : undefined
  const rels = reader.text('xl/_rels/workbook.xml.rels')
  if (relationId && rels !== null) {
    for (const match of rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*?)\/?>/g)) {
      const attrs = attributes(match[1]!)
      if (attrs.get('Id') === relationId && attrs.get('Target')) {
        const path = partPath(attrs.get('Target')!)
        if (reader.has(path)) return { path, date1904 }
      }
    }
  }
  if (reader.has('xl/worksheets/sheet1.xml')) return { path: 'xl/worksheets/sheet1.xml', date1904 }
  throw broken()
}

/** Whether the bytes are a ZIP archive (an .xlsx). */
export const isZip = (data: Buffer) => data.length >= 4 && data.readUInt32LE(0) === 0x04034B50

/**
 * The rows of the first worksheet with at least one value, cells as text: shared and inline strings as written,
 * numbers without float noise (a date-formatted number as an ISO date 2021-05-03, a „00000“-formatted one padded),
 * booleans as ja/nein, formula results as their value, errors (#NV) empty. More than `maxRows` rows or a value right
 * of `maxColumns` columns: 413 child_import_too_many_rows / child_import_too_many_columns; a cell longer than
 * `maxCellChars`: 413 child_import_cell_too_long (with its row).
 */
export function readXlsxRows(data: Buffer, limits: XlsxLimits): XlsxRow[] {
  if (!isZip(data)) throw broken()
  const reader = new ZipReader(data, zipEntries(data, limits), limits)
  const { path, date1904 } = firstSheet(reader)
  const strings = sharedStrings(reader.text('xl/sharedStrings.xml'))
  const styles = cellStyles(reader.text('xl/styles.xml'))
  const sheet = reader.text(path)!
  const sheetData = /<(?:\w+:)?sheetData\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?sheetData>)/.exec(sheet)?.[1] ?? ''

  const rows: XlsxRow[] = []
  let line = 0
  for (const rowMatch of sheetData.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const number = Number(attributes(rowMatch[1]!).get('r'))
    line = Number.isInteger(number) && number > line ? number : line + 1
    const cells: string[] = []
    let column = -1
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attrs = attributes(cellMatch[1]!)
      const at = columnOf(attrs.get('r') ?? '')
      column = at >= 0 ? at : column + 1
      const value = cellValue(attrs, cellMatch[2] ?? '', strings, styles, date1904)
      if (value.trim() === '') continue
      if (column >= limits.maxColumns) throw new ServiceError(413, 'child_import_too_many_columns', { max: limits.maxColumns })
      if (value.length > limits.maxCellChars) throw new ServiceError(413, 'child_import_cell_too_long', { line, max: limits.maxCellChars })
      while (cells.length < column) cells.push('')
      cells[column] = value
    }
    if (cells.length === 0) continue
    if (rows.length >= limits.maxRows) throw new ServiceError(413, 'child_import_too_many_rows', { max: limits.maxRows })
    rows.push({ line, cells })
  }
  return rows
}

function cellValue(attrs: Map<string, string>, inner: string, strings: string[], styles: CellStyle[], date1904: boolean): string {
  const type = attrs.get('t') ?? 'n'
  if (type === 'inlineStr') {
    const item = /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(inner)
    return item ? itemText(item[1]!) : ''
  }
  const raw = /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1]
  if (raw === undefined) return ''
  const value = decodeXml(raw)
  switch (type) {
    case 's': return strings[Number(value)] ?? ''
    case 'str': return value
    case 'b': return value.trim() === '1' ? 'ja' : 'nein'
    case 'e': return ''
    // Strict OOXML: an ISO date (and time).
    case 'd': return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value
    default: {
      const number = Number(value)
      if (value.trim() === '' || !Number.isFinite(number)) return value
      const style = styles[Number(attrs.get('s') ?? 0)]
      if (style?.date) return excelSerialToIso(number, date1904) ?? numberText(number)
      const text = numberText(number)
      return style && style.zeros > text.length && /^\d+$/.test(text) ? text.padStart(style.zeros, '0') : text
    }
  }
}
