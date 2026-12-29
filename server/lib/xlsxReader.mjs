// „Kinder übernehmen“: a small, defensive reader for the worksheets of an Excel file (.xlsx, Office Open XML), without
// a library. Plain JavaScript, because it runs in a worker thread (server/lib/xlsxWorker.mjs, started by
// server/lib/xlsx.ts with a time and memory limit; the Dockerfile copies both files into the runtime image – the
// server's bundle cannot hold a worker file).
//
// The file is untrusted:
// - ZIP: the central directory is read from its end record, only the parts needed are unpacked (node:zlib inflateRaw,
//   each capped while inflating), ZIP64, encryption and unknown compression are refused, size and CRC-32 are checked.
// - XML: read by one forward scan (XmlScanner): every character is looked at a bounded number of times – no regular
//   expression runs over the XML, nothing is searched again from a later start when a closing part is missing (a
//   missing `>`, quote, `?>`, `-->` or `]]>` ends the file as broken). No DTD (refused), only the five predefined
//   entities and character references.
// Errors are XlsxError objects with the HTTP status and the codes of „Kinder übernehmen“ (child_import_*).

import { crc32, inflateRawSync } from 'node:zlib'

export class XlsxError extends Error {
  constructor(status, code, details) {
    super(code)
    this.status = status
    this.code = code
    this.details = details
  }
}

const broken = () => new XlsxError(400, 'child_import_file_broken')
const tooBig = () => new XlsxError(413, 'child_import_too_big')

/** Excel's last row. */
const MAX_LINE = 1_048_576

// ---- ZIP ------------------------------------------------------------------------

/** The central directory: the archive's entries by name. */
function zipEntries(zip, limits) {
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
  const entries = new Map()
  let at = directoryAt
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014B50) throw broken()
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    if (at + 46 + nameLength > end) throw broken()
    const flags = zip.readUInt16LE(at + 8)
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString(flags & 0x0800 ? 'utf8' : 'latin1')
    const entry = {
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
  constructor(zip, entries, limits) {
    this.zip = zip
    this.entries = entries
    this.limits = limits
    this.unpacked = 0
  }

  has(name) {
    return this.entries.has(name)
  }

  /** The part as text (UTF-8), null when the archive does not hold it. */
  text(name) {
    const entry = this.entries.get(name)
    if (!entry) return null
    // Bit 0: encrypted (a password-protected workbook is no ZIP at all, but a ZIP may still claim it).
    if (entry.flags & 0x0001) throw new XlsxError(400, 'child_import_file_protected')
    if (entry.size > this.limits.maxEntryBytes || this.unpacked + entry.size > this.limits.maxUnpackedBytes) throw tooBig()
    const local = entry.localOffset
    if (local + 30 > this.zip.length || this.zip.readUInt32LE(local) !== 0x04034B50) throw broken()
    const dataAt = local + 30 + this.zip.readUInt16LE(local + 26) + this.zip.readUInt16LE(local + 28)
    if (dataAt + entry.compressedSize > this.zip.length) throw broken()
    const raw = this.zip.subarray(dataAt, dataAt + entry.compressedSize)
    let data
    if (entry.method === 0) data = raw
    else if (entry.method === 8) {
      try {
        // Never more than the part may hold, whatever its header claims (a ZIP bomb stops here).
        data = inflateRawSync(raw, { maxOutputLength: Math.min(this.limits.maxEntryBytes, this.limits.maxUnpackedBytes - this.unpacked) + 1 })
      }
      catch (error) {
        if (error instanceof RangeError || error?.code === 'ERR_BUFFER_TOO_LARGE') throw tooBig()
        throw broken()
      }
    }
    else throw broken()
    if (data.length !== entry.size || (crc32(data) >>> 0) !== entry.crc) throw broken()
    this.unpacked += data.length
    return data.toString('utf8')
  }
}

/** The archive opened for reading its parts (also for Word files, docxReader.mjs); 400 child_import_file_broken when it is no ZIP. */
export function openZip(data, limits) {
  if (!isZip(data)) throw broken()
  return new ZipReader(data, zipEntries(data, limits), limits)
}

/** The names of the archive's parts, from its directory alone (nothing is unpacked); refusals as openZip. */
export function zipEntryNames(data, limits) {
  return isZip(data) ? [...zipEntries(data, limits).keys()] : []
}

// ---- XML ------------------------------------------------------------------------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/**
 * XML text with its entities and character references resolved. The pattern is anchored at each „&“ and reads at most
 * nine characters after it, so it stays linear.
 */
export function decodeXml(text) {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name]
    const code = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ''
  })
}

export const OPEN = 1
export const CLOSE = 2
export const TEXT = 3

const isSpace = code => code === 32 || code === 9 || code === 10 || code === 13

/** The name without its namespace prefix (`x:row` → `row`). */
const localName = name => name.slice(name.lastIndexOf(':') + 1)

/**
 * The tokens of an XML text, strictly forward: start tags (OPEN, with `name`, `selfClosing` and the range of their
 * attributes), end tags (CLOSE) and text (TEXT; `scanner.text(token)` decodes it, CDATA comes as it is). Processing
 * instructions and comments are skipped; a DTD, or a part without its end (`>`, a closing quote, `?>`, `-->`, `]]>`),
 * makes the file broken. Every search starts where the last one ended, so the whole text is read in linear time.
 */
export class XmlScanner {
  constructor(xml) {
    this.xml = xml
    this.pos = 0
  }

  next() {
    const xml = this.xml
    for (;;) {
      const from = this.pos
      if (from >= xml.length) return null
      const lt = xml.indexOf('<', from)
      if (lt !== from) {
        const end = lt < 0 ? xml.length : lt
        this.pos = end
        return { kind: TEXT, start: from, end, cdata: false }
      }
      const second = xml.charCodeAt(lt + 1)
      if (second === 63 /* ? */) {
        const close = xml.indexOf('?>', lt + 2)
        if (close < 0) throw broken()
        this.pos = close + 2
        continue
      }
      if (second === 33 /* ! */) {
        if (xml.startsWith('<!--', lt)) {
          const close = xml.indexOf('-->', lt + 4)
          if (close < 0) throw broken()
          this.pos = close + 3
          continue
        }
        if (xml.startsWith('<![CDATA[', lt)) {
          const close = xml.indexOf(']]>', lt + 9)
          if (close < 0) throw broken()
          this.pos = close + 3
          return { kind: TEXT, start: lt + 9, end: close, cdata: true }
        }
        // <!DOCTYPE …> and anything else: an Excel file never has them.
        throw broken()
      }
      if (second === 47 /* / */) {
        const close = xml.indexOf('>', lt + 2)
        if (close < 0) throw broken()
        let nameEnd = lt + 2
        while (nameEnd < close && !isSpace(xml.charCodeAt(nameEnd))) nameEnd++
        this.pos = close + 1
        return { kind: CLOSE, name: localName(xml.slice(lt + 2, nameEnd)) }
      }
      // A start tag: its end is the first „>“ outside quotes.
      let nameEnd = lt + 1
      while (nameEnd < xml.length) {
        const code = xml.charCodeAt(nameEnd)
        if (isSpace(code) || code === 47 || code === 62) break
        nameEnd++
      }
      let at = nameEnd
      let quote = 0
      for (; at < xml.length; at++) {
        const code = xml.charCodeAt(at)
        if (quote) {
          if (code === quote) quote = 0
        }
        else if (code === 34 || code === 39) quote = code
        else if (code === 62) break
      }
      if (at >= xml.length) throw broken()
      const selfClosing = xml.charCodeAt(at - 1) === 47 && at - 1 >= nameEnd
      this.pos = at + 1
      return { kind: OPEN, name: localName(xml.slice(lt + 1, nameEnd)), selfClosing, attrStart: nameEnd, attrEnd: selfClosing ? at - 1 : at }
    }
  }

  /** A TEXT token's text, entities resolved (CDATA as it is). */
  text(token) {
    const raw = this.xml.slice(token.start, token.end)
    return token.cdata ? raw : decodeXml(raw)
  }

  /**
   * The attributes of an OPEN token, in one left-to-right pass (names without their namespace prefix; the first of a
   * name counts; an attribute without a quoted value makes the file broken).
   */
  attributes(token) {
    const xml = this.xml
    const end = token.attrEnd
    const result = new Map()
    let at = token.attrStart
    while (at < end) {
      while (at < end && isSpace(xml.charCodeAt(at))) at++
      if (at >= end) break
      const nameStart = at
      while (at < end) {
        const code = xml.charCodeAt(at)
        if (isSpace(code) || code === 61 /* = */) break
        at++
      }
      const name = localName(xml.slice(nameStart, at))
      while (at < end && isSpace(xml.charCodeAt(at))) at++
      if (at >= end || xml.charCodeAt(at) !== 61) {
        // A name without a value: no attribute (the scan has moved on past the name).
        if (at === nameStart) at++
        continue
      }
      at++
      while (at < end && isSpace(xml.charCodeAt(at))) at++
      const quote = xml[at]
      if (quote !== '"' && quote !== "'") throw broken()
      const close = xml.indexOf(quote, at + 1)
      if (close < 0 || close >= end) throw broken()
      if (!result.has(name)) result.set(name, decodeXml(xml.slice(at + 1, close)))
      at = close + 1
    }
    return result
  }
}

/**
 * Collects the text of a string item (`<si>`, `<is>`): the text of its `<t>` elements, the phonetic runs (`<rPh>`)
 * left out. Fed with the tokens inside the item.
 */
class ItemText {
  constructor() {
    this.value = ''
    this.inT = false
    this.phonetic = 0
  }

  feed(scanner, token) {
    if (token.kind === OPEN) {
      if (token.selfClosing) return
      if (token.name === 'rPh') this.phonetic++
      else if (token.name === 't') this.inT = true
    }
    else if (token.kind === CLOSE) {
      if (token.name === 'rPh' && this.phonetic > 0) this.phonetic--
      else if (token.name === 't') this.inT = false
    }
    else if (this.inT && this.phonetic === 0) this.value += scanner.text(token)
  }
}

function sharedStrings(xml) {
  if (xml === null) return []
  const scanner = new XmlScanner(xml)
  const strings = []
  let item = null
  for (let token = scanner.next(); token; token = scanner.next()) {
    if (token.kind === OPEN && token.name === 'si') {
      if (item) strings.push(item.value)
      if (token.selfClosing) {
        strings.push('')
        item = null
      }
      else item = new ItemText()
    }
    else if (token.kind === CLOSE && token.name === 'si') {
      if (item) strings.push(item.value)
      item = null
    }
    else if (item) item.feed(scanner, token)
  }
  if (item) strings.push(item.value)
  return strings
}

/** Built-in number formats that show a date (the time-only ones 18–21 and 45–47 are no dates). */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58])

/**
 * Whether a format code shows a date: a day or year part outside quotes, escapes and [colour/locale] parts. One pass;
 * an unclosed quote or bracket runs to the end of the code.
 */
export function isDateFormatCode(code) {
  let bare = ''
  for (let at = 0; at < code.length; at++) {
    const char = code[at]
    if (char === '"' || char === '[') {
      const close = code.indexOf(char === '"' ? '"' : ']', at + 1)
      if (close < 0) break
      at = close
    }
    else if (char === '\\') at++
    else bare += char
  }
  bare = bare.toLowerCase()
  return (bare.includes('d') || bare.includes('y')) && !bare.includes('general')
}

/** Per cell style (the `s` index): whether it shows a date, and the zero padding of a format like „00000“ (PLZ). */
function cellStyles(xml) {
  if (xml === null) return []
  const scanner = new XmlScanner(xml)
  const codes = new Map()
  const styles = []
  // Only the first <cellXfs> (the <xf> of <cellStyleXfs> are no cell styles).
  let inCellXfs = false
  let cellXfsDone = false
  for (let token = scanner.next(); token; token = scanner.next()) {
    if (token.kind === OPEN) {
      if (token.name === 'numFmt') {
        const attrs = scanner.attributes(token)
        codes.set(Number(attrs.get('numFmtId')), attrs.get('formatCode') ?? '')
      }
      else if (token.name === 'cellXfs' && !cellXfsDone && !token.selfClosing) inCellXfs = true
      else if (token.name === 'xf' && inCellXfs) {
        const id = Number(scanner.attributes(token).get('numFmtId') ?? 0)
        const code = codes.get(id)
        styles.push({
          date: code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id),
          zeros: code !== undefined && /^0+$/.test(code) ? code.length : 0,
        })
      }
    }
    else if (token.kind === CLOSE && token.name === 'cellXfs' && inCellXfs) {
      inCellXfs = false
      cellXfsDone = true
    }
  }
  return styles
}

/** „AB12“ → column 27 (0-based); -1 without letters. */
function columnOf(reference) {
  let column = 0
  let letters = 0
  for (; letters < 3 && letters < reference.length; letters++) {
    const code = reference.charCodeAt(letters) & ~32
    if (code < 65 || code > 90) break
    column = column * 26 + code - 64
  }
  return letters === 0 ? -1 : column - 1
}

/** A number as a list means it: no float noise (0.1 + 0.2), no exponent for phone-like integers. */
function numberText(value) {
  if (Number.isInteger(value)) return Math.abs(value) < 1e21 ? value.toFixed(0) : String(value)
  return String(Number(value.toPrecision(15)))
}

const DAY_MS = 86_400_000

/**
 * An Excel day number as an ISO date (the same rule as excelSerialToIso in shared/domain/childImport.ts, which a test
 * keeps in step): the 1900 system with Excel's fictitious 29 February 1900 (day 60), or the 1904 system.
 */
export function serialToIso(serial, date1904) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null
  const day = Math.floor(serial)
  const base = date1904 ? Date.UTC(1904, 0, 1) : day < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)
  return new Date(base + day * DAY_MS).toISOString().slice(0, 10)
}

/** The path of a relation's target inside the archive (relative to xl/, or absolute from the root). */
function partPath(target) {
  const absolute = target.startsWith('/')
  const parts = absolute ? [] : ['xl']
  for (const part of target.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}

/** Longest sheet name kept (Excel allows 31 characters). */
const MAX_SHEET_NAME = 100

/**
 * The worksheets in the order of the workbook (xl/workbook.xml – not the order of the relations or of the files), each
 * with its name, whether it is hidden and its part, and whether the workbook counts dates from 1904. More than
 * `maxSheets` sheets: 413 child_import_too_many_sheets (before any sheet is read). Left out: a sheet whose relation is
 * missing or is no worksheet (a chart sheet, a macro sheet), whose part the archive does not hold, or whose part an
 * earlier sheet already names. Names are trimmed, NFC and unique (a second „Kinder“ becomes „Kinder (2)“; an empty one
 * „Blatt 3“). Without any sheet listed, xl/worksheets/sheet1.xml is read as „Tabelle1“ if it is there.
 */
function workbookSheets(reader, limits) {
  const workbook = reader.text('xl/workbook.xml')
  if (workbook === null) throw broken()
  let date1904 = false
  const listed = []
  const scanner = new XmlScanner(workbook)
  for (let token = scanner.next(); token; token = scanner.next()) {
    if (token.kind !== OPEN) continue
    if (token.name === 'workbookPr') {
      const value = scanner.attributes(token).get('date1904')
      date1904 = value === '1' || value === 'true'
    }
    else if (token.name === 'sheet') {
      if (listed.length >= limits.maxSheets) throw new XlsxError(413, 'child_import_too_many_sheets', { max: limits.maxSheets })
      const attrs = scanner.attributes(token)
      const state = attrs.get('state') ?? ''
      listed.push({ name: attrs.get('name') ?? '', relationId: attrs.get('id') ?? '', hidden: state === 'hidden' || state === 'veryHidden' })
    }
  }
  const relations = new Map()
  const rels = reader.text('xl/_rels/workbook.xml.rels')
  if (rels !== null) {
    const scanner = new XmlScanner(rels)
    for (let token = scanner.next(); token; token = scanner.next()) {
      if (token.kind !== OPEN || token.name !== 'Relationship') continue
      const attrs = scanner.attributes(token)
      const id = attrs.get('Id')
      // The first relation of an id counts (a second one would be a trick).
      if (id && attrs.get('Target') && !relations.has(id)) relations.set(id, { target: attrs.get('Target'), type: attrs.get('Type') ?? '' })
    }
  }
  const sheets = []
  const paths = new Set()
  const names = new Set()
  for (const [index, sheet] of listed.entries()) {
    const relation = relations.get(sheet.relationId)
    if (!relation || (relation.type !== '' && !relation.type.endsWith('worksheet'))) continue
    const path = partPath(relation.target)
    if (!reader.has(path) || paths.has(path)) continue
    paths.add(path)
    const base = sheet.name.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, MAX_SHEET_NAME) || `Blatt ${index + 1}`
    let name = base
    for (let number = 2; names.has(name.toLowerCase()); number++) name = `${base} (${number})`
    names.add(name.toLowerCase())
    sheets.push({ name, hidden: sheet.hidden, path })
  }
  if (sheets.length === 0 && reader.has('xl/worksheets/sheet1.xml')) sheets.push({ name: 'Tabelle1', hidden: false, path: 'xl/worksheets/sheet1.xml' })
  if (sheets.length === 0) throw broken()
  return { sheets, date1904 }
}

/** Whether the bytes are a ZIP archive (an .xlsx). */
export const isZip = data => data.length >= 4 && data.readUInt32LE(0) === 0x04034B50

function cellValue(attrs, value, inline, strings, styles, date1904) {
  const type = attrs.get('t') ?? 'n'
  if (type === 'inlineStr') return inline ?? ''
  if (value === null) return ''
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
      if (style?.date) return serialToIso(number, date1904) ?? numberText(number)
      const text = numberText(number)
      return style && style.zeros > text.length && /^\d+$/.test(text) ? text.padStart(style.zeros, '0') : text
    }
  }
}

/** Refusals that concern one sheet only: the sheet is listed without its rows, the others are read. */
const SHEET_PROBLEMS = new Set(['child_import_too_many_rows', 'child_import_too_many_columns', 'child_import_cell_too_long'])

/**
 * The rows of one worksheet with at least one value (see readXlsxWorkbook). `used` holds what the sheets before it
 * kept (rows, cells, characters) – the totals are checked against all sheets together; what this sheet keeps is added
 * to `counted`, so a refused sheet gives nothing back to the totals.
 */
function readSheetRows(xml, shared, used, counted, limits) {
  const { strings, styles, date1904 } = shared
  const scanner = new XmlScanner(xml)
  const rows = []
  let line = 0
  let inSheetData = false
  /** The open row's cells (null outside a row). */
  let cells = null
  let column = -1
  /** The open cell: its attributes, the text of its <v>, its inline string. */
  let cell = null
  let inValue = false

  const finishCell = () => {
    if (!cell) return
    const at = columnOf(cell.attrs.get('r') ?? '')
    column = at >= 0 ? at : column + 1
    const value = cellValue(cell.attrs, cell.value, cell.inline?.value ?? null, strings, styles, date1904)
    cell = null
    inValue = false
    if (value.trim() === '') return
    if (column >= limits.maxColumns) throw new XlsxError(413, 'child_import_too_many_columns', { max: limits.maxColumns })
    if (value.length > limits.maxCellChars) throw new XlsxError(413, 'child_import_cell_too_long', { line, max: limits.maxCellChars })
    counted.chars += value.length
    if (used.chars + counted.chars > limits.maxTotalChars) throw tooBig()
    while (cells.length < column) cells.push('')
    cells[column] = value
  }
  const finishRow = () => {
    if (!cells) return
    finishCell()
    const done = cells
    cells = null
    if (done.length === 0) return
    if (rows.length >= limits.maxRows) throw new XlsxError(413, 'child_import_too_many_rows', { max: limits.maxRows })
    counted.rows++
    counted.cells += done.length
    if (used.rows + counted.rows > limits.maxTotalRows || used.cells + counted.cells > limits.maxTotalCells) throw tooBig()
    rows.push({ line, cells: done })
  }

  for (let token = scanner.next(); token; token = scanner.next()) {
    if (!inSheetData) {
      if (token.kind === OPEN && token.name === 'sheetData') {
        if (token.selfClosing) break
        inSheetData = true
      }
      continue
    }
    if (token.kind === OPEN) {
      if (token.name === 'row') {
        // An unclosed row ends where the next one starts.
        finishRow()
        const number = Number(scanner.attributes(token).get('r'))
        line = Number.isInteger(number) && number > line && number <= MAX_LINE ? number : line + 1
        cells = []
        column = -1
        if (token.selfClosing) finishRow()
      }
      else if (token.name === 'c' && cells) {
        finishCell()
        cell = { attrs: scanner.attributes(token), value: null, inline: null }
        if (token.selfClosing) finishCell()
      }
      else if (cell && cell.inline && token.name !== 'is') cell.inline.feed(scanner, token)
      else if (cell && token.name === 'v') {
        if (cell.value === null) cell.value = ''
        inValue = !token.selfClosing
      }
      else if (cell && token.name === 'is' && !token.selfClosing && !cell.inline) cell.inline = new ItemText()
    }
    else if (token.kind === CLOSE) {
      if (token.name === 'sheetData') break
      if (token.name === 'row') finishRow()
      else if (token.name === 'c') finishCell()
      else if (token.name === 'v') inValue = false
      else if (cell?.inline) cell.inline.feed(scanner, token)
    }
    else if (cell) {
      if (inValue) cell.value += scanner.text(token)
      else if (cell.inline) cell.inline.feed(scanner, token)
    }
  }
  finishRow()
  return rows
}

/**
 * Every worksheet of an Excel file in the order of the workbook (workbookSheets: at most `maxSheets`), each with its
 * name, whether it is hidden, and its rows with at least one value, cells as text: shared and inline strings as
 * written, numbers without float noise (a date-formatted number as an ISO date 2021-05-03, a „00000“-formatted one
 * padded), booleans as ja/nein, formula results as their value, errors (#NV) empty.
 *
 * Limits of one sheet – more than `maxRows` rows, a value right of `maxColumns` columns, a cell longer than
 * `maxCellChars` – leave that sheet without rows and with its `problem` (code child_import_too_many_rows /
 * _too_many_columns / _cell_too_long and details); the other sheets are read. Limits of all sheets together – more than
 * `maxTotalRows` rows, `maxTotalCells` cells (counted as stored, the empty ones left of a value too) or `maxTotalChars`
 * characters – refuse the file: 413 child_import_too_big, checked here, so the worker never hands more to the server
 * (many cells may point to one long shared string: small inside the worker, but copied for every cell when the rows
 * are posted). Parts are unpacked within the ZIP limits of all parts together.
 */
export function readXlsxWorkbook(data, limits) {
  const reader = openZip(data, limits)
  const { sheets, date1904 } = workbookSheets(reader, limits)
  const shared = {
    strings: sharedStrings(reader.text('xl/sharedStrings.xml')),
    styles: cellStyles(reader.text('xl/styles.xml')),
    date1904,
  }
  const used = { rows: 0, cells: 0, chars: 0 }
  return sheets.map((sheet) => {
    const counted = { rows: 0, cells: 0, chars: 0 }
    try {
      const rows = readSheetRows(reader.text(sheet.path), shared, used, counted, limits)
      used.rows += counted.rows
      used.cells += counted.cells
      used.chars += counted.chars
      return { name: sheet.name, hidden: sheet.hidden, rows, problem: null }
    }
    catch (error) {
      if (!(error instanceof XlsxError) || !SHEET_PROBLEMS.has(error.code)) throw error
      return { name: sheet.name, hidden: sheet.hidden, rows: [], problem: { code: error.code, details: error.details ?? {} } }
    }
  })
}
