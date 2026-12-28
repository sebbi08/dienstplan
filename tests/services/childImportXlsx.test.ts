import { describe, expect, it } from 'vitest'
import { readXlsxRows, isDateFormatCode, type XlsxLimits } from '../../server/lib/xlsx'
import { ServiceError } from '../../server/lib/errors'
import { OPEN, XlsxError, XmlScanner, serialToIso } from '../../server/lib/xlsxReader.mjs'
import { excelSerialToIso } from '../../shared/domain/childImport'
import { testXlsx, testZip } from '../helpers/xlsx'

/**
 * The reader of Excel files for „Kinder übernehmen“ (server/lib/xlsx.ts): real small .xlsx files built in the test
 * (tests/helpers/xlsx.ts: a hand-made ZIP with deflate), shared and inline strings, numbers, dates of both date systems,
 * and the refusals of broken files and ZIP bombs.
 */
const LIMITS: XlsxLimits = {
  maxZipEntries: 50, maxEntryBytes: 200_000, maxUnpackedBytes: 500_000, maxRows: 20, maxColumns: 10, maxCellChars: 100,
  maxTotalChars: 100_000,
}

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

  it('refuses too many rows, a value beyond the columns and an overlong cell', async () => {
    const rows = Array.from({ length: 21 }, (_, index) => [`Kind ${index}`])
    expect(await failure(() => readXlsxRows(testXlsx(rows), LIMITS))).toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 20 } })
    const wide = [Array.from({ length: 11 }, (_, index) => `S${index}`)]
    expect(await failure(() => readXlsxRows(testXlsx(wide), LIMITS))).toEqual({ status: 413, code: 'child_import_too_many_columns', details: { max: 10 } })
    // An empty cell far right is no column.
    expect((await readXlsxRows(testXlsx([[...Array.from({ length: 3 }, () => 'a'), ...Array.from({ length: 12 }, () => ({ xml: '<c r="$REF" t="s"/>' }))]]), LIMITS)))
      .toEqual([{ line: 1, cells: ['a', 'a', 'a'] }])
    expect(await failure(() => readXlsxRows(testXlsx([['Notiz'], ['x'.repeat(101)]]), LIMITS)))
      .toEqual({ status: 413, code: 'child_import_cell_too_long', details: { line: 2, max: 100 } })
  })
})

describe('reading untrusted XML in linear time, in a worker with a time limit', () => {
  /** As much as the real limits allow for one part. */
  const BIG: XlsxLimits = {
    maxZipEntries: 50, maxEntryBytes: 20 * 1024 * 1024, maxUnpackedBytes: 60 * 1024 * 1024, maxRows: 2006, maxColumns: 100, maxCellChars: 2000,
    // As readChildImportFile sets it: the table's 3 M characters plus headings and title lines.
    maxTotalChars: 3_000_000 + 6 * 100 * 2000,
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
    expect(await readXlsxRows(small, { ...LIMITS, maxTotalChars: 200 })).toHaveLength(3)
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
