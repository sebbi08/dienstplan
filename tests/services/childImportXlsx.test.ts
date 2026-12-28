import { describe, expect, it } from 'vitest'
import { readXlsxRows, isDateFormatCode, type XlsxLimits } from '../../server/lib/xlsx'
import { ServiceError } from '../../server/lib/errors'
import { testXlsx, testZip } from '../helpers/xlsx'

/**
 * The reader of Excel files for „Kinder übernehmen“ (server/lib/xlsx.ts): real small .xlsx files built in the test
 * (tests/helpers/xlsx.ts: a hand-made ZIP with deflate), shared and inline strings, numbers, dates of both date systems,
 * and the refusals of broken files and ZIP bombs.
 */
const LIMITS: XlsxLimits = {
  maxZipEntries: 50, maxEntryBytes: 200_000, maxUnpackedBytes: 500_000, maxRows: 20, maxColumns: 10, maxCellChars: 100,
}

function failure(run: () => unknown): { status: number; code: string; details?: Record<string, unknown> } | null {
  try {
    run()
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
  it('reads the first sheet: shared strings, numbers, dates, the PLZ format and empty cells', () => {
    const file = testXlsx([
      ['Vorname', 'Nachname', 'Geburtsdatum', 'PLZ', 'Notiz'],
      ['Mia', 'Sonne', { n: 44319, s: 1 }, { n: 1234, s: 3 }, 'Nüsse & <Milch>'],
      ['Ben', 'Mond', { n: 44320.5, s: 2 }, 69123, null],
      [null, null, null, null, null],
      ['Zoe', null, 0.30000000000000004, 4917012345678, null],
    ])
    expect(readXlsxRows(file, LIMITS)).toEqual([
      { line: 1, cells: ['Vorname', 'Nachname', 'Geburtsdatum', 'PLZ', 'Notiz'] },
      { line: 2, cells: ['Mia', 'Sonne', '2021-05-03', '01234', 'Nüsse & <Milch>'] },
      { line: 3, cells: ['Ben', 'Mond', '2021-05-04', '69123'] },
      { line: 5, cells: ['Zoe', '', '0.3', '4917012345678'] },
    ])
  })

  it('counts dates from 1904 when the workbook says so', () => {
    expect(readXlsxRows(testXlsx([['Geburtsdatum'], [{ n: 42857, s: 1 }]], { date1904: true }), LIMITS)[1]!.cells).toEqual(['2021-05-03'])
  })

  it('follows the relation to the first sheet, whatever its file is called', () => {
    expect(readXlsxRows(testXlsx([['Vorname'], ['Mia']], { sheetName: 'worksheets/kinder.xml' }), LIMITS)[1]!.cells).toEqual(['Mia'])
  })

  it('reads inline strings, rich text, booleans, formula results, errors and Strict dates', () => {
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
    expect(readXlsxRows(file, LIMITS)[1]!.cells).toEqual(['Mia ', 'ja', 'nein', 'Mia x', '', '2021-05-03'])
  })

  it('reads cells without references, namespace prefixes, character references and phonetic runs', () => {
    const file = sharedSheet(
      '<x:worksheet><x:sheetData><x:row><x:c t="s"><x:v>0</x:v></x:c><x:c t="s"><x:v>1</x:v></x:c></x:row>'
      + '<x:row><x:c t="s"><x:v>2</x:v></x:c><x:c><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      '<x:sst><x:si><x:t>Vor&#x6E;ame</x:t></x:si><x:si><x:r><x:t>Ge</x:t></x:r><x:r><x:t>b.</x:t></x:r></x:si>'
      + '<x:si><x:t>J&#246;rg</x:t><x:rPh><x:t>yorg</x:t></x:rPh></x:si></x:sst>',
    )
    expect(readXlsxRows(file, LIMITS)).toEqual([
      { line: 1, cells: ['Vorname', 'Geb.'] },
      { line: 2, cells: ['Jörg', '7'] },
    ])
  })

  it('knows date formats', () => {
    for (const code of ['dd/mm/yyyy;@', 'DD.MM.YYYY', 'd. mmmm yyyy', '[$-407]dddd, d. mmmm yyyy', 'yyyy-mm-dd hh:mm']) expect(isDateFormatCode(code), code).toBe(true)
    for (const code of ['General', '0.00', '00000', 'hh:mm', '#,##0 "Tage"', '[Red]0.0', '\\d0']) expect(isDateFormatCode(code), code).toBe(false)
  })
})

describe('refusing files it cannot or must not read', () => {
  it('refuses garbage, a ZIP without workbook, unknown compression, a wrong CRC and a wrong size', () => {
    expect(failure(() => readXlsxRows(Buffer.from('PK\u0003\u0004 nonsense'), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(failure(() => readXlsxRows(Buffer.from('not a zip at all'), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(failure(() => readXlsxRows(testZip([{ name: 'word/document.xml', data: '<w/>' }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    const workbook = { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>' }
    expect(failure(() => readXlsxRows(testZip([{ ...workbook, method: 12 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(failure(() => readXlsxRows(testZip([{ ...workbook, crc: 1234 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    expect(failure(() => readXlsxRows(testZip([{ ...workbook, method: 0, declaredSize: 5 }]), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
    // A truncated archive (the end record cut off).
    const whole = testXlsx([['Vorname'], ['Mia']])
    expect(failure(() => readXlsxRows(whole.subarray(0, whole.length - 30), LIMITS))).toEqual({ status: 400, code: 'child_import_file_broken' })
  })

  it('refuses an encrypted part', () => {
    const file = testZip([{ name: 'xl/workbook.xml', data: '<workbook/>', flags: 0x0001 }])
    expect(failure(() => readXlsxRows(file, LIMITS))).toEqual({ status: 400, code: 'child_import_file_protected' })
  })

  it('stops a ZIP bomb: a part that unpacks larger than it may, whatever its header claims', () => {
    const bomb = Buffer.alloc(5_000_000, 0x41)
    // Claimed small: inflating stops at the cap.
    const lying = testZip([{ name: 'xl/workbook.xml', data: bomb, declaredSize: 100 }])
    expect(failure(() => readXlsxRows(lying, LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
    // Claimed honestly: refused before inflating.
    expect(failure(() => readXlsxRows(testZip([{ name: 'xl/workbook.xml', data: bomb }]), LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
    // Many parts that are fine alone but too much together.
    const half = `<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>${' '.repeat(190_000)}`
    const together = testZip([
      { name: 'xl/workbook.xml', data: half },
      { name: 'xl/_rels/workbook.xml.rels', data: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>${' '.repeat(190_000)}` },
      { name: 'xl/sharedStrings.xml', data: `<sst>${' '.repeat(190_000)}</sst>` },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData/></worksheet>' },
    ])
    expect(failure(() => readXlsxRows(together, LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('refuses too many entries', () => {
    const entries = Array.from({ length: 51 }, (_, index) => ({ name: `x/${index}.xml`, data: '<x/>' }))
    expect(failure(() => readXlsxRows(testZip(entries), LIMITS))).toEqual({ status: 413, code: 'child_import_too_big' })
  })

  it('refuses too many rows, a value beyond the columns and an overlong cell', () => {
    const rows = Array.from({ length: 21 }, (_, index) => [`Kind ${index}`])
    expect(failure(() => readXlsxRows(testXlsx(rows), LIMITS))).toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 20 } })
    const wide = [Array.from({ length: 11 }, (_, index) => `S${index}`)]
    expect(failure(() => readXlsxRows(testXlsx(wide), LIMITS))).toEqual({ status: 413, code: 'child_import_too_many_columns', details: { max: 10 } })
    // An empty cell far right is no column.
    expect(readXlsxRows(testXlsx([[...Array.from({ length: 3 }, () => 'a'), ...Array.from({ length: 12 }, () => ({ xml: '<c r="$REF" t="s"/>' }))]]), LIMITS))
      .toEqual([{ line: 1, cells: ['a', 'a', 'a'] }])
    expect(failure(() => readXlsxRows(testXlsx([['Notiz'], ['x'.repeat(101)]]), LIMITS)))
      .toEqual({ status: 413, code: 'child_import_cell_too_long', details: { line: 2, max: 100 } })
  })
})
