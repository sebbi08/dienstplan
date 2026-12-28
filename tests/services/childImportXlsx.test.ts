import { describe, expect, it } from 'vitest'
import { readXlsxSheets, isDateFormatCode, type XlsxLimits, type XlsxRunLimits } from '../../server/lib/xlsx'
import { ServiceError } from '../../server/lib/errors'
import { OPEN, XlsxError, XmlScanner, serialToIso } from '../../server/lib/xlsxReader.mjs'
import { excelSerialToIso } from '../../shared/domain/childImport'
import { testWorkbook, testXlsx, testZip } from '../helpers/xlsx'

/**
 * The reader of Excel files for „Kinder übernehmen“ (server/lib/xlsx.ts): real small .xlsx files built in the test
 * (tests/helpers/xlsx.ts: a hand-made ZIP with deflate), shared and inline strings, numbers, dates of both date systems,
 * every sheet in the order of the workbook, and the refusals of broken files, ZIP bombs and hostile lists of sheets.
 */
const LIMITS: XlsxLimits = {
  maxZipEntries: 50, maxEntryBytes: 200_000, maxUnpackedBytes: 500_000, maxSheets: 5, maxRows: 20, maxColumns: 10, maxCellChars: 100,
  maxTotalChars: 100_000, maxTotalRows: 60, maxTotalCells: 300,
}

/** The rows of the first sheet. */
const readXlsxRows = async (data: Buffer, limits: XlsxLimits, run?: XlsxRunLimits) => (await readXlsxSheets(data, limits, run))[0]!.rows

async function failure(run: () => Promise<unknown>): Promise<{ status: number; code: string; details?: Record<string, unknown> } | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    if (!(error instanceof ServiceError)) throw error
    return { status: error.statusCode, code: error.code, ...(error.details ? { details: error.details } : {}) }
  }
}

const sharedSheet = (sheet: string, strings: string, styles = '') => testZip([
  { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="A" r:id="rId1"/></sheets></workbook>' },
  { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/a.xml"/></Relationships>' },
  { name: 'xl/sharedStrings.xml', data: strings },
  ...(styles ? [{ name: 'xl/styles.xml', data: styles }] : []),
  { name: 'xl/worksheets/a.xml', data: sheet },
])

describe('reading an Excel file', () => {
  it('reads the first sheet: shared strings, numbers, dates, the PLZ format and empty cells', async () => {
    const file = testXlsx([
      ['Vorname', 'Nachname', 'Geburtsdatum', 'PLZ', 'Notiz'],
      ['Mia', 'Sonne', { n: 44319, s: 1 }, { n: 1234, s: 3 }, 'Nüsse & <Milch>'],
      ['Ben', 'Mond', { n: 44320.5, s: 2 }, 69123, null],
      [null, null, null, null, null],
      ['Zoe', null, 0.30000000000000004, 4917012345678, null],
    ])
    expect((await readXlsxRows(file, LIMITS))).toEqual([
      { line: 1, cells: ['Vorname', 'Nachname', 'Geburtsdatum', 'PLZ', 'Notiz'] },
      { line: 2, cells: ['Mia', 'Sonne', '2021-05-03', '01234', 'Nüsse & <Milch>'] },
      { line: 3, cells: ['Ben', 'Mond', '2021-05-04', '69123'] },
      { line: 5, cells: ['Zoe', '', '0.3', '4917012345678'] },
    ])
  })

  it('counts dates from 1904 when the workbook says so', async () => {
    expect((await readXlsxRows(testXlsx([['Geburtsdatum'], [{ n: 42857, s: 1 }]], { date1904: true }), LIMITS))[1]!.cells).toEqual(['2021-05-03'])
  })

  it('follows the relation to the first sheet, whatever its file is called', async () => {
    expect((await readXlsxRows(testXlsx([['Vorname'], ['Mia']], { sheetName: 'worksheets/kinder.xml' }), LIMITS))[1]!.cells).toEqual(['Mia'])
  })

  it('reads inline strings, rich text, booleans, formula results, errors and Strict dates', async () => {
    const file = testXlsx([
      ['A', 'B', 'C', 'D', 'E', 'F'],
      [
        { xml: '<c r="$REF" t="inlineStr"><is><r><t>Mi</t></r><r><rPr><b/></rPr><t xml:space="preserve">a </t></r><rPh><t>ミア</t></rPh></is></c>' },
        { xml: '<c r="$REF" t="b"><v>1</v></c>' },
        { xml: '<c r="$REF" t="b"><v>0</v></c>' },
        { xml: '<c r="$REF" t="str"><f>A2&amp;"x"</f><v>Mia x</v></c>' },
        { xml: '<c r="$REF" t="e"><v>#N/A</v></c>' },
        { xml: '<c r="$REF" t="d"><v>2021-05-03T00:00:00</v></c>' },
      ],
    ])
    expect((await readXlsxRows(file, LIMITS))[1]!.cells).toEqual(['Mia ', 'ja', 'nein', 'Mia x', '', '2021-05-03'])
  })

  it('reads cells without references, namespace prefixes, character references and phonetic runs', async () => {
    const file = sharedSheet(
      '<x:worksheet><x:sheetData><x:row><x:c t="s"><x:v>0</x:v></x:c><x:c t="s"><x:v>1</x:v></x:c></x:row>'
      + '<x:row><x:c t="s"><x:v>2</x:v></x:c><x:c><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      '<x:sst><x:si><x:t>Vor&#x6E;ame</x:t></x:si><x:si><x:r><x:t>Ge</x:t></x:r><x:r><x:t>b.</x:t></x:r></x:si>'
      + '<x:si><x:t>J&#246;rg</x:t><x:rPh><x:t>yorg</x:t></x:rPh></x:si></x:sst>',
    )
    expect((await readXlsxRows(file, LIMITS))).toEqual([
      { line: 1, cells: ['Vorname', 'Geb.'] },
      { line: 2, cells: ['Jörg', '7'] },
    ])
  })

  it('knows date formats', async () => {
    for (const code of ['dd/mm/yyyy;@', 'DD.MM.YYYY', 'd. mmmm yyyy', '[$-407]dddd, d. mmmm yyyy', 'yyyy-mm-dd hh:mm']) expect(isDateFormatCode(code), code).toBe(true)
    for (const code of ['General', '0.00', '00000', 'hh:mm', '#,##0 "Tage"', '[Red]0.0', '\\d0']) expect(isDateFormatCode(code), code).toBe(false)
  })
})

describe('refusing files it cannot or must not read', () => {
  it('refuses garbage, a ZIP without workbook, unknown compression, a wrong CRC and a wrong size', async () => {
    expect(await failure(() => readXlsxRows(Buffer.from('PK\u0003\u0004 nonsense'), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(await failure(() => readXlsxRows(Buffer.from('not a zip at all'), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(await failure(() => readXlsxRows(testZip([{ name: 'word/document.xml', data: '<w/>' }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    const workbook = { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>' }
    expect(await failure(() => readXlsxRows(testZip([{ ...workbook, method: 12 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(await failure(() => readXlsxRows(testZip([{ ...workbook, crc: 1234 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(await failure(() => readXlsxRows(testZip([{ ...workbook, method: 0, declaredSize: 5 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    // A truncated archive (the end record cut off).
    const whole = testXlsx([['Vorname'], ['Mia']])
    expect(await failure(() => readXlsxRows(whole.subarray(0, whole.length - 30), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
  })

  it('refuses an encrypted part', async () => {
    const file = testZip([{ name: 'xl/workbook.xml', data: '<workbook/>', flags: 0x0001 }])
    expect(await failure(() => readXlsxRows(file, LIMITS))).toEqual({ status: 400, code: 'child_import_file_protected' })
  })

  it('stops a ZIP bomb: a part that unpacks larger than it may, whatever its header claims', async () => {
    const bomb = Buffer.alloc(5_000_000, 0x41)
    // Claimed small: inflating stops at the cap.
    const lying = testZip([{ name: 'xl/workbook.xml', data: bomb, declaredSize: 100 }])
    expect(await failure(() => readXlsxRows(lying, LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
    // Claimed honestly: refused before inflating.
    expect(await failure(() => readXlsxRows(testZip([{ name: 'xl/workbook.xml', data: bomb }]), LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
    // Many parts that are fine alone but too much together.
    const half = `<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>${' '.repeat(190_000)}`
    const together = testZip([
      { name: 'xl/workbook.xml', data: half },
      { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>${' '.repeat(190_000)}` },
      { name: 'xl/sharedStrings.xml', data: `<sst>${' '.repeat(190_000)}</sst>` },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData/></worksheet>' },
    ])
    expect(await failure(() => readXlsxRows(together, LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('refuses too many entries', async () => {
    const entries = Array.from({ length: 51 }, (_, index) => ({ name: `x/${index}.xml`, data: '<x/>' }))
    expect(await failure(() => readXlsxRows(testZip(entries), LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('leaves a sheet with too many rows, a value beyond the columns or an overlong cell without rows, and reads the others', async () => {
    const problem = async (file: Buffer) => (await readXlsxSheets(file, LIMITS)).map(sheet => [sheet.name, sheet.rows.length, sheet.problem])
    const rows = Array.from({ length: 21 }, (_, index) => [`Kind ${index}`])
    expect(await problem(testXlsx(rows))).toEqual([['Kinder', 0, { code: 'child_import_too_many_rows', details: { max: 20 } }], ['Zweites', 1, null]])
    const wide = [Array.from({ length: 11 }, (_, index) => `S${index}`)]
    expect(await problem(testXlsx(wide))).toEqual([['Kinder', 0, { code: 'child_import_too_many_columns', details: { max: 10 } }], ['Zweites', 1, null]])
    // An empty cell far right is no column.
    expect((await readXlsxRows(testXlsx([[...Array.from({ length: 3 }, () => 'a'), ...Array.from({ length: 12 }, () => ({ xml: '<c r="$REF" t="s"/>' }))]]), LIMITS)))
      .toEqual([{ line: 1, cells: ['a', 'a', 'a'] }])
    expect(await problem(testXlsx([['Notiz'], ['x'.repeat(101)]])))
      .toEqual([['Kinder', 0, { code: 'child_import_cell_too_long', details: { line: 2, max: 100 } }], ['Zweites', 1, null]])
  })
})

describe('reading untrusted XML in linear time, in a worker with a time limit', () => {
  /** As much as the real limits allow for one part. */
  const BIG: XlsxLimits = {
    maxZipEntries: 50, maxEntryBytes: 20 * 1024 * 1024, maxUnpackedBytes: 60 * 1024 * 1024, maxSheets: 20, maxRows: 2006, maxColumns: 100,
    maxCellChars: 2000,
    // As readChildImportFile sets them: the tables' totals plus headings and title lines.
    maxTotalChars: 3_000_000 + 6 * 100 * 2000, maxTotalRows: 10_000 + 6 * 20, maxTotalCells: 400_000 + 6 * 20 * 100,
  }
  const MB20 = 20 * 1024 * 1024
  /** A workbook whose first sheet (or shared strings) is `xml`, compressed – 20 MB of repeated tags pack into some KB. */
  const crafted = (sheet: string, strings = '<sst/>') => testZip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: strings },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ])
  const timed = async (run: () => Promise<unknown>) => {
    const start = performance.now()
    const result = await failure(run)
    return { result, ms: performance.now() - start }
  }

  it('scans each character a bounded number of times: missing closing parts end the file, never a search again', () => {
    const count = (xml: string) => {
      const scanner = new XmlScanner(xml)
      let tokens = 0
      for (let token = scanner.next(); token; token = scanner.next()) {
        tokens++
        if (token.kind === OPEN) scanner.attributes(token)
      }
      return tokens
    }
    // Each was quadratic with the patterns before (400 000 × „<row>“ took 6.5 s, 80 000 × „<sheetData>“ 14.6 s).
    const cases: [string, () => unknown][] = [
      ['unclosed <row> 20 MB', () => expect(count('<row>'.repeat(MB20 / 5))).toBe(MB20 / 5)],
      ['unclosed <sheetData> 20 MB', () => count('<sheetData>'.repeat(Math.floor(MB20 / 11)))],
      ['an attribute run of 20 MB', () => expect(count(`<c ${'a'.repeat(MB20)}>`)).toBe(1)],
      ['an attribute run without end', () => expect(() => count(`<c ${'a'.repeat(MB20)}`)).toThrow(XlsxError)],
      ['a quote without end', () => expect(() => count(`<c r="${'x'.repeat(MB20)}`)).toThrow(XlsxError)],
      ['„<c“ repeated', () => expect(() => count('<c'.repeat(MB20 / 2))).toThrow(XlsxError)],
      ['„a=a=…“', () => expect(() => count(`<c ${'a='.repeat(MB20 / 2)}>`)).toThrow(XlsxError)],
      ['end tags without „>“', () => expect(() => count('</row'.repeat(MB20 / 5))).toThrow(XlsxError)],
      ['a comment without end', () => expect(() => count(`<!--${'<row>'.repeat(MB20 / 5)}`)).toThrow(XlsxError)],
    ]
    for (const [label, run] of cases) {
      const start = performance.now()
      run()
      // Linear: 20 MB in well under the time the old patterns took for 0.4 MB (generous for a busy test machine).
      expect(performance.now() - start, label).toBeLessThan(3000)
    }
    // No DTD: an Excel file never has one, and so no entity can be defined.
    expect(() => count('<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>')).toThrow(XlsxError)
  })

  it('reads or refuses crafted 20 MB parts (a few KB packed) quickly, through the worker', async () => {
    const rows = await timed(() => readXlsxRows(crafted(`<worksheet><sheetData>${'<row>'.repeat(MB20 / 5 - 10)}`), BIG))
    expect(rows.result).toBeNull()
    expect(rows.ms).toBeLessThan(8000)
    for (const sheet of [
      `<worksheet><sheetData><row><c r="A1" ${'a'.repeat(MB20 - 100)}`,
      `<worksheet>${'<sheetData>'.repeat(Math.floor(MB20 / 11) - 10)}`,
      `<worksheet><sheetData><row>${'<c'.repeat(MB20 / 2 - 50)}`,
    ]) {
      const file = crafted(sheet)
      expect(file.length).toBeLessThan(200_000)
      const { result, ms } = await timed(() => readXlsxRows(file, BIG))
      expect(ms).toBeLessThan(8000)
      if (result) expect(result.code).toBe('child_import_file_broken')
    }
    const strings = await timed(() => readXlsxRows(crafted('<worksheet><sheetData/></worksheet>', `<sst>${'<si>'.repeat(MB20 / 4 - 10)}`), BIG))
    expect(strings.ms).toBeLessThan(8000)
  }, 60_000)

  it('refuses too many characters in all cells inside the worker: one long shared string in every cell is never posted', async () => {
    const row = `<row>${'<c t="s"><v>0</v></c>'.repeat(100)}</row>`
    const file = crafted(`<worksheet><sheetData>${row.repeat(2006)}</sheetData></worksheet>`, `<sst><si><t>${'x'.repeat(2000)}</t></si></sst>`)
    // About 400 M characters as rows, packed into some KB.
    expect(file.length).toBeLessThan(50_000)
    globalThis.gc?.()
    const before = process.memoryUsage().heapUsed
    expect(await failure(() => readXlsxRows(file, BIG))).toEqual({ status: 413, code: 'child_import_too_big' })
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(50 * 1024 * 1024)
    // The same total in-process, with a small limit.
    const small = testXlsx([['Vorname', 'Notiz'], ['Mia', 'x'.repeat(90)], ['Ben', 'y'.repeat(90)]])
    expect(await failure(() => readXlsxRows(small, { ...LIMITS, maxTotalChars: 150 }))).toEqual({ status: 413, code: 'child_import_too_big' })
    // „falsches Blatt“ of the second sheet counts too.
    expect(await readXlsxRows(small, { ...LIMITS, maxTotalChars: 220 })).toHaveLength(3)
    expect(await failure(() => readXlsxRows(small, { ...LIMITS, maxTotalChars: 200 }))).toEqual({ status: 413, code: 'child_import_too_big' })
  }, 60_000)

  it('stops the worker after its time limit and refuses a second file while one is read', async () => {
    const file = testXlsx([['Vorname'], ['Mia']])
    // Starting a worker alone takes longer than 1 ms.
    expect(await failure(() => readXlsxRows(file, LIMITS, { timeoutMs: 1, heapMb: 64 }))).toEqual({ status: 422, code: 'child_import_file_slow' })
    const first = readXlsxRows(file, LIMITS)
    expect(await failure(() => readXlsxRows(file, LIMITS))).toEqual({ status: 429, code: 'child_import_busy' })
    expect(await first).toEqual([{ line: 1, cells: ['Vorname'] }, { line: 2, cells: ['Mia'] }])
    // Afterwards the next file is read again.
    expect(await readXlsxRows(file, LIMITS)).toHaveLength(2)
  })

  it('caps row numbers at Excel\'s last row', async () => {
    const file = sharedSheet('<worksheet><sheetData><row r="20000000"><c t="s"><v>0</v></c></row><row r="1e300"><c t="s"><v>0</v></c></row></sheetData></worksheet>', '<sst><si><t>Mia</t></si></sst>')
    expect(await readXlsxRows(file, LIMITS)).toEqual([{ line: 1, cells: ['Mia'] }, { line: 2, cells: ['Mia'] }])
  })

  it('counts Excel day numbers like the shared rule', () => {
    for (let serial = 1; serial < 80_000; serial += 37) {
      expect(serialToIso(serial, false), String(serial)).toBe(excelSerialToIso(serial, false))
      expect(serialToIso(serial, true), String(serial)).toBe(excelSerialToIso(serial, true))
    }
  })
})

describe('reading every sheet of a workbook', () => {
  const names = async (file: Buffer, limits = LIMITS) => (await readXlsxSheets(file, limits)).map(sheet => [sheet.name, sheet.hidden, sheet.rows.length])
  /** A workbook with a hand-written list of sheets and relations, and the parts named in `parts`. */
  const listed = (sheets: string, relations: string, parts: Record<string, string>) => testZip([
    { name: 'xl/workbook.xml', data: `<workbook><sheets>${sheets}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships>${relations}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Mia</t></si></sst>' },
    ...Object.entries(parts).map(([name, data]) => ({ name, data })),
  ])
  const ONE_ROW = '<worksheet><sheetData><row><c t="s"><v>0</v></c></row></sheetData></worksheet>'

  it('reads the sheets in the order of the workbook, with their names, hidden ones marked, strings shared', async () => {
    const file = testWorkbook([
      { name: 'Stammdaten', rows: [['Kind-Nr.', 'Vorname', 'Nachname'], [7, 'Mia', 'Sonne'], [8, 'Ben', 'Mond']] },
      { name: 'Eltern', rows: [['Kind-Nr.', 'Name', 'Telefon'], [7, 'Anna Sonne', '0170 1'], [7, 'Bernd Sonne', '0170 2']] },
      { name: 'Listen', hidden: true, rows: [['Gruppe'], ['Bären']] },
      { name: 'Leer', rows: [] },
    ])
    const sheets = await readXlsxSheets(file, LIMITS)
    expect(sheets.map(sheet => [sheet.name, sheet.hidden, sheet.problem])).toEqual([
      ['Stammdaten', false, null], ['Eltern', false, null], ['Listen', true, null], ['Leer', false, null],
    ])
    expect(sheets[0]!.rows).toEqual([{ line: 1, cells: ['Kind-Nr.', 'Vorname', 'Nachname'] }, { line: 2, cells: ['7', 'Mia', 'Sonne'] }, { line: 3, cells: ['8', 'Ben', 'Mond'] }])
    expect(sheets[1]!.rows.map(row => row.cells)).toEqual([['Kind-Nr.', 'Name', 'Telefon'], ['7', 'Anna Sonne', '0170 1'], ['7', 'Bernd Sonne', '0170 2']])
    expect(sheets[3]!.rows).toEqual([])
  })

  it('leaves out sheets without a worksheet behind them and makes the names unique', async () => {
    const file = listed(
      '<sheet name="Kinder" r:id="r1"/><sheet name="kinder" r:id="r2"/><sheet name="Ohne" r:id="r9"/><sheet name="Diagramm" r:id="r3"/>'
      + '<sheet name="Fehlt" r:id="r4"/><sheet name="Gleich" r:id="r5"/><sheet name="Raus" r:id="r6"/><sheet name="  " r:id="r7"/>',
      '<Relationship Id="r1" Type="x/worksheet" Target="worksheets/a.xml"/><Relationship Id="r2" Target="/xl/worksheets/b.xml"/>'
      + '<Relationship Id="r1" Target="worksheets/c.xml"/>'
      + '<Relationship Id="r3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/>'
      + '<Relationship Id="r4" Target="worksheets/missing.xml"/><Relationship Id="r5" Target="worksheets/../worksheets/a.xml"/>'
      + '<Relationship Id="r6" Target="../../../../etc/passwd"/><Relationship Id="r7" Target="worksheets/c.xml"/>',
      {
        'xl/worksheets/a.xml': ONE_ROW, 'xl/worksheets/b.xml': ONE_ROW, 'xl/worksheets/c.xml': ONE_ROW,
        'xl/chartsheets/sheet1.xml': ONE_ROW, 'etc/passwd': ONE_ROW,
      },
    )
    // „Ohne“: no relation; „Diagramm“: a chart sheet; „Fehlt“: no part; „Gleich“: the part of „Kinder“ again; „Raus“: a path
    // above the archive's root stays inside it (etc/passwd of the archive – a worksheet like any other, harmless).
    expect(await names(file, { ...LIMITS, maxSheets: 10 })).toEqual([
      ['Kinder', false, 1], ['kinder (2)', false, 1], ['Raus', false, 1], ['Blatt 8', false, 1],
    ])
  })

  it('reads sheet1.xml when the workbook lists no sheet it can find, and is broken without any', async () => {
    expect(await names(listed('<sheet name="X" r:id="nope"/>', '', { 'xl/worksheets/sheet1.xml': ONE_ROW }))).toEqual([['Tabelle1', false, 1]])
    expect(await failure(() => readXlsxSheets(listed('<sheet name="X" r:id="nope"/>', '', {}), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
  })

  it('refuses more sheets than allowed before reading any, also a list of 100 000, quickly', async () => {
    const six = Array.from({ length: 6 }, (_, index) => ({ name: `Blatt ${index}`, rows: [['a']] }))
    expect(await failure(() => readXlsxSheets(testWorkbook(six), LIMITS))).toEqual({ status: 413, code: 'child_import_too_many_sheets', details: { max: 5 } })
    expect(await names(testWorkbook(six.slice(0, 5)))).toHaveLength(5)
    const many = listed('<sheet name="x" r:id="r1"/>'.repeat(100_000), '<Relationship Id="r1" Target="worksheets/a.xml"/>', { 'xl/worksheets/a.xml': ONE_ROW })
    const start = performance.now()
    expect(await failure(() => readXlsxSheets(many, { ...LIMITS, maxEntryBytes: 5_000_000, maxUnpackedBytes: 10_000_000 })))
      .toEqual({ status: 413, code: 'child_import_too_many_sheets', details: { max: 5 } })
    expect(performance.now() - start).toBeLessThan(5000)
  })

  it('counts rows, cells and characters of all sheets together, a sheet\'s rows on their own', async () => {
    const sheet = (name: string, count: number, text = 'x') => ({ name, rows: Array.from({ length: count }, () => [text, text]) })
    // 20 rows per sheet are allowed, 60 in all: three full sheets fit, a fourth is too much.
    expect(await names(testWorkbook([sheet('A', 20), sheet('B', 20), sheet('C', 20)]))).toEqual([['A', false, 20], ['B', false, 20], ['C', false, 20]])
    expect(await failure(() => readXlsxSheets(testWorkbook([sheet('A', 20), sheet('B', 20), sheet('C', 20), sheet('D', 1)]), LIMITS)))
      .toEqual({ status: 413, code: 'child_import_too_big' })
    // A sheet over its own limit gives its rows back: the others still fit.
    const over = await readXlsxSheets(testWorkbook([sheet('A', 20), sheet('Zu lang', 21), sheet('B', 20), sheet('C', 20)]), LIMITS)
    expect(over.map(entry => [entry.name, entry.rows.length, entry.problem?.code ?? null]))
      .toEqual([['A', 20, null], ['Zu lang', 0, 'child_import_too_many_rows'], ['B', 20, null], ['C', 20, null]])
    // Cells: 3 × 20 rows × 5 columns = 300 fit, one more cell does not (a far-right value counts the empty ones left of it).
    const wide = (name: string) => ({ name, rows: Array.from({ length: 20 }, () => [null, null, null, null, 'x']) })
    expect(await names(testWorkbook([wide('A'), wide('B'), wide('C')]))).toHaveLength(3)
    expect(await failure(() => readXlsxSheets(testWorkbook([wide('A'), wide('B'), wide('C'), { name: 'D', rows: [['x']] }]), { ...LIMITS, maxTotalRows: 100 })))
      .toEqual({ status: 413, code: 'child_import_too_big' })
    // Characters: 2 sheets × 20 rows × 2 cells × 90 = 7200.
    const text = 'y'.repeat(90)
    expect(await names(testWorkbook([sheet('A', 20, text), sheet('B', 20, text)]), { ...LIMITS, maxTotalChars: 7200 })).toHaveLength(2)
    expect(await failure(() => readXlsxSheets(testWorkbook([sheet('A', 20, text), sheet('B', 20, text)]), { ...LIMITS, maxTotalChars: 7199 })))
      .toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('stops 20 sheets of crafted 20 MB each (a few KB packed) at the unpacked total, through the worker, quickly', async () => {
    const BIG: XlsxLimits = {
      maxZipEntries: 50, maxEntryBytes: 20 * 1024 * 1024, maxUnpackedBytes: 60 * 1024 * 1024, maxSheets: 20, maxRows: 2006, maxColumns: 100,
      maxCellChars: 2000, maxTotalChars: 4_200_000, maxTotalRows: 10_120, maxTotalCells: 412_000,
    }
    const part = `<worksheet><sheetData>${'<row>'.repeat((20 * 1024 * 1024) / 5 - 10)}</sheetData></worksheet>`
    const file = testZip([
      { name: 'xl/workbook.xml', data: `<workbook><sheets>${Array.from({ length: 20 }, (_, index) => `<sheet name="S${index}" r:id="r${index}"/>`).join('')}</sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships>${Array.from({ length: 20 }, (_, index) => `<Relationship Id="r${index}" Target="worksheets/s${index}.xml"/>`).join('')}</Relationships>` },
      ...Array.from({ length: 20 }, (_, index) => ({ name: `xl/worksheets/s${index}.xml`, data: part })),
    ])
    expect(file.length).toBeLessThan(5 * 1024 * 1024)
    const start = performance.now()
    expect(await failure(() => readXlsxSheets(file, BIG))).toEqual({ status: 413, code: 'child_import_too_big' })
    expect(performance.now() - start).toBeLessThan(10_000)
  }, 60_000)
})
