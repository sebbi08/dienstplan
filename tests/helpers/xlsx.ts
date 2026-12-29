import { crc32, deflateRawSync } from 'node:zlib'

/**
 * Builds small Excel files (.xlsx) for the tests of „Kinder übernehmen“, independent of server/lib/zip.ts and of the
 * reader: a hand-made ZIP (local headers, central directory, end record; deflate via node:zlib) whose headers a test can
 * falsify (declared size, CRC, flags, method) to play a broken file or a ZIP bomb.
 */
export interface TestZipEntry {
  name: string
  data: Buffer | string
  /** 8 = deflate (default), 0 = stored, anything else as given. */
  method?: number
  /** The uncompressed size the headers claim (default: the real one). */
  declaredSize?: number
  crc?: number
  flags?: number
}

export function testZip(entries: TestZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8')
    const method = entry.method ?? 8
    const body = method === 8 ? deflateRawSync(data) : data
    const name = Buffer.from(entry.name, 'utf8')
    const crc = entry.crc ?? (crc32(data) >>> 0)
    const size = entry.declaredSize ?? data.length
    const flags = (entry.flags ?? 0) | 0x0800
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034B50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014B50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(flags, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(body.length, 20)
    header.writeUInt32LE(size, 24)
    header.writeUInt16LE(name.length, 28)
    header.writeUInt32LE(offset, 42)
    locals.push(local, name, body)
    central.push(header, name)
    offset += 30 + name.length + body.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054B50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A cell of testXlsx: text (as a shared string), a number with an optional style index, or raw cell XML. */
export type TestCell = string | number | { n: number; s: number } | { xml: string } | null

/** The shared strings of a test workbook: each text once, by its index. */
class TestStrings {
  readonly texts: string[] = []
  indexOf(text: string): number {
    const at = this.texts.indexOf(text)
    if (at >= 0) return at
    this.texts.push(text)
    return this.texts.length - 1
  }

  xml(): string {
    return `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.texts.length}">`
      + this.texts.map(text => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join('') + '</sst>'
  }
}

const STYLES = '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="165" formatCode="00000"/></numFmts>'
  + '<cellXfs count="4"><xf numFmtId="0" fontId="0"/><xf numFmtId="14" fontId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>'

/** The <sheetData> rows of a test sheet. */
function sheetRowsXml(rows: TestCell[][], strings: TestStrings): string {
  // A … Z, AA … (up to ZZ).
  const letter = (index: number): string => (index < 26 ? String.fromCharCode(65 + index) : letter(Math.floor(index / 26) - 1) + letter(index % 26))
  return rows.map((cells, rowIndex) => {
    const xml = cells.map((cell, column) => {
      const ref = `${letter(column)}${rowIndex + 1}`
      if (cell === null) return ''
      if (typeof cell === 'string') return `<c r="${ref}" t="s"><v>${strings.indexOf(cell)}</v></c>`
      if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`
      if ('xml' in cell) return cell.xml.replace('$REF', ref)
      return `<c r="${ref}" s="${cell.s}"><v>${cell.n}</v></c>`
    }).join('')
    return `<row r="${rowIndex + 1}">${xml}</row>`
  }).join('')
}

/**
 * A workbook whose first sheet holds `rows` (texts as shared strings, numbers as numbers), and a second sheet „Zweites“
 * with one cell. Styles: 0 general, 1 the built-in date format 14, 2 a custom date format „dd/mm/yyyy“, 3 the custom
 * „00000“ (PLZ).
 */
export function testXlsx(rows: TestCell[][], options: { date1904?: boolean; extraEntries?: TestZipEntry[]; sheetName?: string } = {}): Buffer {
  const strings = new TestStrings()
  const sheetRows = sheetRowsXml(rows, strings)
  const sheetPath = options.sheetName ?? 'worksheets/sheet1.xml'
  return testZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + `<workbookPr${options.date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Kinder" sheetId="1" r:id="rId7"/>`
        + '<sheet name="Zweites" sheetId="2" r:id="rId8"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId8" Type="worksheet" Target="worksheets/sheet2.xml"/>'
        + `<Relationship Id="rId7" Type="worksheet" Target="${sheetPath}"/></Relationships>`,
    },
    { name: 'xl/sharedStrings.xml', data: strings.xml() },
    { name: 'xl/styles.xml', data: STYLES },
    {
      name: `xl/${sheetPath}`,
      data: '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + `<dimension ref="A1:Z99"/><sheetData>${sheetRows}</sheetData></worksheet>`,
    },
    { name: 'xl/worksheets/sheet2.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>falsches Blatt</t></is></c></row></sheetData></worksheet>' },
    ...options.extraEntries ?? [],
  ])
}

/** A sheet of testWorkbook: its name, its rows (as testXlsx's), hidden in Excel. */
export interface TestSheet {
  name: string
  rows: TestCell[][]
  hidden?: boolean
}

/**
 * A workbook with the sheets in this order (shared strings and styles as testXlsx). The relations are listed in the
 * reverse order and the sheet files numbered backwards, so a reader that follows anything but the workbook's order of
 * the sheets is caught.
 */
export function testWorkbook(sheets: TestSheet[], options: { extraEntries?: TestZipEntry[] } = {}): Buffer {
  const strings = new TestStrings()
  const parts = sheets.map((sheet, index) => ({
    ...sheet, id: `rId${index + 10}`, file: `worksheets/sheet${sheets.length - index}.xml`, xml: sheetRowsXml(sheet.rows, strings),
  }))
  return testZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets>'
        + parts.map((part, index) => `<sheet name="${escapeXml(part.name)}" sheetId="${index + 1}"${part.hidden ? ' state="hidden"' : ''} r:id="${part.id}"/>`).join('')
        + '</sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + [...parts].reverse().map(part => `<Relationship Id="${part.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${part.file}"/>`).join('')
        + '</Relationships>',
    },
    { name: 'xl/sharedStrings.xml', data: strings.xml() },
    { name: 'xl/styles.xml', data: STYLES },
    ...parts.map(part => ({
      name: `xl/${part.file}`,
      data: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${part.xml}</sheetData></worksheet>`,
    })),
    ...options.extraEntries ?? [],
  ])
}
