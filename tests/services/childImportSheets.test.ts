import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { children } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { ServiceError } from '../../server/lib/errors'
import { readSetting, writeSetting } from '../../server/services/appSettings'
import { commitChildImport, previewChildImport, readChildImportFile, rememberedMapping } from '../../server/services/childImport'
import { getChild } from '../../server/services/children'
import type { ChildImportInput, ChildImportSheetInput } from '../../shared/domain/childImport'
import { questionId } from '../helpers/consents'
import { addChild, addUser, asChildViewer, createTestDb, permissionsOf } from '../helpers/fixtures'
import { testWorkbook } from '../helpers/xlsx'

/**
 * „Kinder übernehmen“ with several sheets (server/services/childImport.ts): every sheet of a workbook read and offered,
 * the rows of the other sheets matched to the children of the Hauptblatt by Kind-Nummer or by name (and birth date),
 * several rows of an „Eltern“ sheet as several Bezugspersonen, different values for the same field as a conflict, rows
 * without a child (or with several) skipped and named, the assignment remembered by heading (never by a sheet's name).
 */
const NOW = new Date('2026-12-28T09:00:00.000Z')
const TODAY = '2026-12-28'
/** Leitung or Träger in the office. */
const OFFICE = { permissions: permissionsOf('admin'), onTablet: false }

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

async function failed(run: () => Promise<unknown>): Promise<{ status: number; code: string; details?: Record<string, unknown> } | null> {
  try {
    await run()
    return null
  }
  catch (error) {
    if (!(error instanceof ServiceError)) throw error
    return { status: error.statusCode, code: error.code, ...(error.details ? { details: error.details } : {}) }
  }
}

/** A sheet of the input: its headings with their fields (null: „nicht übernehmen“), its rows from line 2. */
function sheet(name: string, columns: [string, string | null][], rows: string[][]): ChildImportSheetInput {
  return {
    name, headings: columns.map(([heading]) => heading), mapping: columns.map(([, field]) => field),
    rows: rows.map(row => [...row, ...Array(columns.length - row.length).fill('')]), lines: rows.map((_, index) => index + 2),
  }
}

const MAIN = sheet('Stammdaten', [['Kind-Nr.', 'childNumber'], ['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geburtsdatum', 'birthDate'], ['Eintritt', 'entryDate']], [
  ['7', 'Mia', 'Sonne', '03.05.2021', '01.09.2024'],
  ['8', 'Ben', 'Mond', '10.01.2022', '01.09.2025'],
  ['9', 'Lea', 'Stern', '02.02.2021', '01.09.2024'],
])
const PARENTS = sheet('Eltern', [
  ['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name'], ['Beziehung', 'contact1.relation'], ['Telefon', 'contact1.phoneHome'],
  ['Abholberechtigt', 'contact1.mayPickUp'], ['E-Mail', 'contact1.email'],
], [
  ['7', 'Anna Sonne', 'Mutter', '06221 1', 'ja', 'anna@example.org'],
  ['7', 'Bernd Sonne', 'Vater', '06221 2', 'nein'],
  ['007', 'Oma Sonne', 'Großmutter', '', 'ja'],
  ['8', 'Carla Mond', 'Mutter', '0170 3', 'ja'],
  ['12', 'Niemand', '', '0170 9'],
  ['', 'Ohne Nummer'],
])

describe('reading a workbook with several sheets', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  it('lists every sheet with its table and its own suggestion; a sheet of Bezugspersonen gets the contact fields', async () => {
    const file = await readChildImportFile(db, OFFICE, 1, {
      filename: 'kinder.xlsx',
      data: testWorkbook([
        { name: 'Stammdaten', rows: [['Kind-Nr.', 'Vorname', 'Nachname', 'Geburtsdatum'], [7, 'Mia', 'Sonne', '03.05.2021']] },
        { name: 'Eltern', rows: [['Kind-Nr.', 'Name', 'Telefon', 'Handy', 'Beziehung', 'Abholberechtigt'], [7, 'Anna Sonne', '06221 1', '', 'Mutter', 'ja'], [7, 'Bernd Sonne']] },
        { name: 'Gesundheit', rows: [['Vorname', 'Nachname', 'Allergien', 'Kinderarzt'], ['Mia', 'Sonne', 'Nüsse', 'Dr. Wolf']] },
        { name: 'Auswahl', hidden: true, rows: [['Gruppen', 'Formen'], ['Bären', 'Ganztags']] },
        { name: 'Notizen', rows: [['nur eine Zelle']] },
      ]),
    }, NOW)
    expect(file.workbook).toBe(true)
    expect(file.sheets.map(entry => [entry.name, entry.hidden, entry.rows.length, entry.unusable])).toEqual([
      ['Stammdaten', false, 1, null], ['Eltern', false, 2, null], ['Gesundheit', false, 1, null], ['Auswahl', true, 1, null], ['Notizen', false, 0, null],
    ])
    expect(file.sheets[0]!.mapping).toEqual(['childNumber', 'firstName', 'lastName', 'birthDate'])
    expect(file.sheets[1]!.mapping).toEqual(['childNumber', 'contact1.name', 'contact1.phoneHome', 'contact1.phoneMobile', 'contact1.relation', 'contact1.mayPickUp'])
    expect(file.sheets[2]!.mapping).toEqual(['firstName', 'lastName', 'allergies', 'pediatricianName'])
    expect(file.sheets[1]!.rows).toEqual([['7', 'Anna Sonne', '06221 1', '', 'Mutter', 'ja'], ['7', 'Bernd Sonne', '', '', '', '']])
  })

  it('lists a sheet over its own limit as not to be taken, and refuses the file only when no sheet is left', async () => {
    const long = Array.from({ length: 2001 }, (_, index) => [`Plz ${index}`, 'Ort'])
    const file = await readChildImportFile(db, OFFICE, 1, {
      filename: 'k.xlsx',
      data: testWorkbook([{ name: 'Kinder', rows: [['Vorname', 'Nachname'], ['Mia', 'Sonne']] }, { name: 'Postleitzahlen', rows: [['PLZ', 'Ort'], ...long] }]),
    }, NOW)
    expect(file.sheets.map(entry => [entry.name, entry.rows.length, entry.unusable])).toEqual([['Kinder', 1, null], ['Postleitzahlen', 0, 'Zu viele Zeilen (höchstens 2000)']])
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { filename: 'k.xlsx', data: testWorkbook([{ name: 'Postleitzahlen', rows: [['PLZ', 'Ort'], ...long] }]) })))
      .toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 2000 } })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { filename: 'k.xlsx', data: testWorkbook([{ name: 'A', rows: [['Vorname', 'Nachname']] }, { name: 'B', rows: [] }]) })))
      .toEqual({ status: 422, code: 'child_import_no_rows' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, {
      filename: 'k.xlsx', data: testWorkbook(Array.from({ length: 21 }, (_, index) => ({ name: `Blatt ${index}`, rows: [['a', 'b'], ['c', 'd']] }))),
    }))).toEqual({ status: 413, code: 'child_import_too_many_sheets', details: { max: 20 } })
  })
})

describe('children from several sheets', () => {
  let db: Db
  let admin: ChildActor
  let sunscreen: number
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    sunscreen = questionId(db, 1, 'mayApplySunscreen')
  })
  const input = (...sheets: ChildImportSheetInput[]): ChildImportInput => ({ sheets, main: 0 })
  const preview = (data: ChildImportInput) => previewChildImport(db, admin, 1, data, NOW)
  const commit = (data: ChildImportInput, include: number[]) => commitChildImport(db, admin, 1, { ...data, include }, NOW)
  const created = () => db.select().from(children).all().map(row => getChild(db, admin, row.id, TODAY))

  it('matches the rows of an „Eltern“ sheet by Kind-Nummer: each row is a Bezugsperson, in order; the number is not stored', () => {
    const result = preview(input(MAIN, PARENTS))
    expect(result.rows.map(row => [row.name, row.status, row.contacts, row.sheets])).toEqual([
      ['Mia Sonne', 'ok', 3, ['Eltern']], ['Ben Mond', 'ok', 1, ['Eltern']], ['Lea Stern', 'ok', 0, []],
    ])
    expect(result.skipped).toEqual([
      { sheet: 'Eltern', line: 6, kind: 'none', reason: 'Kind-Nummer „12“ steht nicht im Hauptblatt' },
      { sheet: 'Eltern', line: 7, kind: 'none', reason: 'Ohne Kind-Nummer und ohne Vor- und Nachnamen des Kindes' },
    ])
    expect(commit(input(MAIN, PARENTS), [0, 1, 2])).toMatchObject({ created: 3, planned: 0 })
    const [mia, ben, lea] = created()
    expect(mia!.contacts.map(contact => [contact.name, contact.relation, contact.phoneHome, contact.mayPickUp, contact.email, contact.note])).toEqual([
      ['Anna Sonne', 'Mutter', '06221 1', true, 'anna@example.org', ''],
      ['Bernd Sonne', 'Vater', '06221 2', false, '', ''],
      ['Oma Sonne', 'Großmutter', '', true, '', ''],
    ])
    expect(ben!.contacts.map(contact => contact.name)).toEqual(['Carla Mond'])
    expect(lea!.contacts).toEqual([])
    expect(mia!.master).toMatchObject({ firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-03', note: '', address: '' })
    expect(JSON.stringify(db.select().from(children).all())).not.toContain('"7"')
  })

  it('matches by first and last name, narrowed by the birth date; skips rows of no child and rows of several', () => {
    const twins = sheet('Stammdaten', [['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geburtsdatum', 'birthDate']], [
      ['Mia', 'Sonne', '03.05.2021'], ['Mia', 'Sonne', '04.06.2022'], ['Ben', 'Mond', '10.01.2022'],
    ])
    const health = sheet('Gesundheit', [['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geb.', 'birthDate'], ['Allergien', 'allergies'], ['Sonnenschutz', `consent:${sunscreen}`]], [
      ['mia', ' SONNE ', '2021-05-03', 'Nüsse', 'ja'],
      ['Mia', 'Sonne', '', 'Milch'],
      ['Mia', 'Sonne', '01.01.2020', 'Ei'],
      ['Ben', 'Mond', '', '', 'x'],
      ['Kai', 'Wind', '', 'Soja'],
      ['Ben', 'Mond', '31.02.2022'],
    ])
    const result = preview(input(twins, health))
    expect(result.rows.map(row => [row.name, row.birthDate, row.status, row.filled])).toEqual([
      ['Mia Sonne', '2021-05-03', 'ok', ['Allergien', '1 Einwilligung']],
      ['Mia Sonne', '2022-06-04', 'ok', []],
      ['Ben Mond', '2022-01-10', 'ok', ['1 Einwilligung']],
    ])
    expect(result.skipped.map(row => [row.line, row.kind, row.reason])).toEqual([
      [3, 'several', 'Passt zu mehreren Kindern im Hauptblatt (Zeilen 2, 3) – bitte eine Kind-Nummer oder das Geburtsdatum dazunehmen'],
      [4, 'none', 'Mia Sonne steht im Hauptblatt mit einem anderen Geburtsdatum'],
      [6, 'none', 'Kai Wind steht nicht im Hauptblatt'],
      [7, 'none', 'Geburtsdatum „31.02.2022“ ist kein Datum'],
    ])
    commit(input(twins, health), [0, 2])
    const [mia, ben] = created()
    expect(mia!.health).toMatchObject({ allergies: 'Nüsse' })
    expect(mia!.consents[sunscreen]).toBe(true)
    expect(ben!.consents[sunscreen]).toBe(true)
  })

  it('takes a name written in one column on the other sheet, and refuses a Kind-Nummer whose name does not fit', () => {
    const notes = sheet('Notizen', [['Nr. Kind', 'childNumber'], ['Kind', 'fullName'], ['Bemerkung', 'note']], [
      ['8', 'Mond, Ben', 'mag Nudeln'], ['9', 'Mia Sonne', 'falsches Kind'],
    ])
    const result = preview(input(MAIN, notes))
    expect(result.rows.map(row => [row.name, row.filled])).toEqual([['Mia Sonne', []], ['Ben Mond', ['Notiz']], ['Lea Stern', []]])
    expect(result.skipped).toEqual([{ sheet: 'Notizen', line: 3, kind: 'none', reason: 'Kind-Nummer „9“ ist im Hauptblatt Lea Stern, hier steht Mia Sonne' }])
  })

  it('marks different values for the same field of a child red, with both places; equal or empty values are fine', () => {
    const main = sheet('Stammdaten', [
      ['Kind-Nr.', 'childNumber'], ['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geburtsdatum', 'birthDate'], ['Allergien', 'allergies'],
      ['Mutter', 'contact1.name'], ['Tel. Mutter', 'contact1.phoneHome'],
    ], [
      ['7', 'Mia', 'Sonne', '03.05.2021', 'Nüsse', 'Anna Sonne', '06221 1'],
      ['8', 'Ben', 'Mond', '10.01.2022', 'Milch', 'Carla Mond', '0170 3'],
      ['9', 'Lea', 'Stern', '02.02.2021', '', 'Dora Stern'],
    ])
    const health = sheet('Gesundheit', [['Kind-Nr.', 'childNumber'], ['Allergien', 'allergies'], ['Masern', 'measlesProof'], ['Eintritt', 'entryDate']], [
      ['7', 'nüsse ', 'ja', '01.09.2024'], ['7', '', 'x', '2024-09-01'], ['8', 'Ei'], ['9', 'Soja', 'ja'], ['9', '', 'nein'],
    ])
    const parents = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name'], ['Telefon', 'contact1.phoneHome'], ['Handy', 'contact1.phoneMobile']], [
      ['7', 'anna sonne', '06221 1', '0170 1'], ['8', 'Carla Mond', '0170 4'], ['9', 'Dora Stern', '', '0170 5'],
    ])
    const result = preview(input(main, health, parents))
    expect(result.rows.map(row => [row.name, row.status, row.problems, row.contacts])).toEqual([
      ['Mia Sonne', 'ok', [], 1],
      ['Ben Mond', 'error', [
        'Allergien: „Milch“ (Blatt „Stammdaten“, Zeile 3) und „Ei“ (Blatt „Gesundheit“, Zeile 4) sind verschieden',
        'Bezugsperson „Carla Mond“: Telefon „0170 3“ (Blatt „Stammdaten“, Zeile 3) und „0170 4“ (Blatt „Eltern“, Zeile 3) sind verschieden',
      ], 1],
      ['Lea Stern', 'error', [
        'Masernschutz nachgewiesen (ja/nein): „ja“ (Blatt „Gesundheit“, Zeile 5) und „nein“ (Blatt „Gesundheit“, Zeile 6) sind verschieden',
      ], 1],
    ])
    // The one Mia: the same person from both sheets, her values filled up.
    commit(input(main, health, parents), [0])
    const [mia] = created()
    expect(mia!.contacts.map(contact => [contact.name, contact.phoneHome, contact.phoneMobile])).toEqual([['Anna Sonne', '06221 1', '0170 1']])
    expect(mia!.health).toMatchObject({ allergies: 'Nüsse', measlesProof: true })
    expect(mia!.master.entryDate).toBe('2024-09-01')
    // A conflicting child chosen anyway undoes the whole import.
    expect(failure(() => commit(input(main, health, parents), [1]))).toEqual({
      status: 409, code: 'child_import_row_failed',
      details: { line: 3, reason: 'Allergien: „Milch“ (Blatt „Stammdaten“, Zeile 3) und „Ei“ (Blatt „Gesundheit“, Zeile 4) sind verschieden' },
    })
    expect(created()).toHaveLength(1)
  })

  it('names the sheet and row of a wrong value from another sheet, and caps the Bezugspersonen of a child', () => {
    const extra = sheet('Gesundheit', [['Kind-Nr.', 'childNumber'], ['Masernschutz', 'measlesProof'], ['Gruppe', 'group']], [['8', 'vielleicht', 'Füchse']])
    const many = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name']], Array.from({ length: 11 }, (_, index) => ['9', `Person ${index}`]))
    const rows = preview(input(MAIN, extra, many)).rows
    expect(rows[1]!.problems).toEqual([
      'Gruppe „Füchse“ gibt es in dieser Einrichtung nicht (Blatt „Gesundheit“, Zeile 2)',
      'Masernschutz „vielleicht“: bitte ja oder nein (Blatt „Gesundheit“, Zeile 2)',
    ])
    expect(rows[2]!.problems).toEqual(['Mehr als 10 Bezugspersonen'])
    const unnamed = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name'], ['Telefon', 'contact1.phoneHome']], [['7', '', '0170']])
    expect(preview(input(MAIN, unnamed)).rows[0]!.problems).toEqual(['Bezugsperson (Blatt „Eltern“, Zeile 2): Name fehlt'])
  })

  it('takes any sheet as the Hauptblatt and refuses a sheet without a way to its child', () => {
    // The Hauptblatt is the second sheet: Eltern rows match by number.
    expect(preview({ sheets: [PARENTS, MAIN], main: 1 }).rows.map(row => row.contacts)).toEqual([3, 1, 0])
    const noKey = sheet('Gesundheit', [['Allergien', 'allergies']], [['Nüsse']])
    expect(failure(() => preview(input(MAIN, noKey)))).toEqual({ status: 400, code: 'child_import_sheet_unmatched', details: { sheet: 'Gesundheit' } })
    // A Kind-Nummer only on the other sheet is no way to the child.
    const mainWithout = { ...MAIN, mapping: MAIN.mapping.map(field => (field === 'childNumber' ? null : field)) }
    expect(failure(() => preview(input(mainWithout, PARENTS)))).toEqual({ status: 400, code: 'child_import_sheet_unmatched', details: { sheet: 'Eltern' } })
    // Without a name and birth date on the Hauptblatt, as before.
    expect(failure(() => preview({ sheets: [MAIN, PARENTS], main: 1 }))).toEqual({ status: 400, code: 'child_import_mapping_incomplete' })
    expect(failure(() => preview({ sheets: [MAIN], main: 1 }))).toEqual({ status: 400, code: 'invalid_input' })
    expect(failure(() => preview({ sheets: [], main: 0 }))).toEqual({ status: 400, code: 'invalid_input' })
    const twice = { ...PARENTS, mapping: PARENTS.mapping.map(field => (field === 'contact1.relation' ? 'contact1.name' : field)) }
    expect(failure(() => preview(input(MAIN, twice)))).toEqual({ status: 400, code: 'child_import_mapping_invalid' })
    expect(created()).toEqual([])
  })

  it('refuses more rows or cells than all sheets may have together', () => {
    const big = (name: string) => sheet(name, [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name']], Array.from({ length: 2000 }, () => ['7', 'x']))
    expect(failure(() => preview(input(MAIN, ...['A', 'B', 'C', 'D', 'E'].map(big))))).toEqual({ status: 413, code: 'child_import_too_big' })
    // 8000 rows of one child: more than maxRowsPerChild – the child is red, the rest is not read.
    const [mia] = preview(input(MAIN, ...['A', 'B', 'C', 'D'].map(big))).rows
    expect(mia).toMatchObject({ status: 'error', problems: ['Mehr als 50 Zeilen auf anderen Blättern gehören zu diesem Kind', 'Mehr als 10 Bezugspersonen'] })
    expect(mia!.people).toHaveLength(10)
  })

  it('stays fast for one child with 10 000 rows of other sheets (by number or by name): stops at the caps, the child red', () => {
    const one = { ...MAIN, rows: [MAIN.rows[0]!], lines: [2] }
    const crowd = (name: string, rows: number, key: (index: number) => string[], keyColumns: [string, string][]) => sheet(name, [
      ...keyColumns, ['Name 1', 'contact1.name'], ['Name 2', 'contact2.name'], ['Name 3', 'contact3.name'],
    ], Array.from({ length: rows }, (_, index) => [...key(index), `Anna${name}${index} Sonne`, `Bernd${name}${index} Sonne`, `Cara${name}${index} Sonne`]))
    const byNumber = ['A', 'B', 'C', 'D', 'E'].map((name, at) => crowd(name, at === 4 ? 1999 : 2000, () => ['7'], [['Kind-Nr.', 'childNumber']]))
    const byName = ['A', 'B', 'C', 'D', 'E'].map((name, at) => crowd(name, at === 4 ? 1999 : 2000, () => ['Mia', 'Sonne'], [['Vorname Kind', 'firstName'], ['Nachname Kind', 'lastName']]))
    for (const others of [byNumber, byName]) {
      const data = input(one, ...others)
      expect(data.sheets.reduce((sum, entry) => sum + entry.rows.length, 0)).toBe(10_000)
      let started = performance.now()
      const result = preview(data)
      expect(performance.now() - started).toBeLessThan(1000)
      expect(result.rows[0]).toMatchObject({ status: 'error', problems: ['Mehr als 50 Zeilen auf anderen Blättern gehören zu diesem Kind', 'Mehr als 10 Bezugspersonen'] })
      expect(result.skippedCount).toBe(0)
      started = performance.now()
      expect(failure(() => commit(data, [0]))).toMatchObject({ status: 409, code: 'child_import_row_failed' })
      expect(performance.now() - started).toBeLessThan(1000)
    }
    // Below the rows' cap the Bezugspersonen stop at one more than 10.
    const rows = preview(input(one, crowd('F', 40, () => ['7'], [['Kind-Nr.', 'childNumber']]))).rows[0]!
    expect([rows.problems, rows.people.length]).toEqual([['Mehr als 10 Bezugspersonen'], 10])
    expect(created()).toEqual([])
  })

  it('reads „-“ as an empty e-mail address: no contradiction to the address on another sheet; a different IBAN is named masked only', () => {
    const main = sheet('Stammdaten', [...MAIN.headings.map((heading, at): [string, string | null] => [heading, MAIN.mapping[at]!]), ['Mutter', 'contact1.name'], ['E-Mail Mutter', 'contact1.email'], ['IBAN', 'iban']], [
      ['7', 'Mia', 'Sonne', '03.05.2021', '01.09.2024', 'Anna Sonne', '-', 'DE89370400440532013000'],
    ])
    const parents = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name'], ['E-Mail', 'contact1.email'], ['IBAN', 'iban']], [
      ['7', 'Anna Sonne', 'anna@example.org', 'DE89 3704 0044 0532 0130 00'],
    ])
    const [row] = preview(input(main, parents)).rows
    expect([row!.status, row!.people[0]!.details]).toEqual(['ok', ['E-Mail: anna@example.org']])
    const other = { ...parents, rows: [['7', 'Anna Sonne', '', 'DE02120300000000202051']] }
    const refused = preview(input(main, other))
    expect(refused.rows[0]!.problems).toEqual([expect.stringMatching(/^IBAN: „DE•.* 3000“ .* und „DE•.* 2051“ .* sind verschieden$/)])
    expect(JSON.stringify(refused)).not.toMatch(/0440532013|0000002020/)
  })

  it('lists each child\'s Bezugspersonen with where they come from, and merges only the same first and last name', () => {
    const main = sheet('Stammdaten', [...MAIN.headings.map((heading, at): [string, string | null] => [heading, MAIN.mapping[at]!]), ['Mutter', 'contact1.name'], ['Tel. Mutter', 'contact1.phoneHome']], [
      ['7', 'Mia', 'Sonne', '03.05.2021', '01.09.2024', 'Anna Sonne', '06221 1'],
      ['8', 'Ben', 'Mond', '10.01.2022', '01.09.2025', 'Mond'],
    ])
    const parents = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name'], ['Beziehung', 'contact1.relation'], ['Handy', 'contact1.phoneMobile'], ['Abholberechtigt', 'contact1.mayPickUp']], [
      // The Hauptblatt's „Mutter“ Anna Sonne: one person, filled up.
      ['7', 'anna sonne', '', '0170 1', 'ja'],
      // A surname alone is never merged – not with the Hauptblatt's „Mond“, not with each other.
      ['8', 'Mond', 'Vater', '0170 2'],
      ['8', 'Mond', 'Mutter', '', 'ja'],
    ])
    const rows = preview(input(main, parents)).rows
    expect(rows.map(row => [row.status, row.contacts, row.people])).toEqual([
      ['ok', 1, [{ name: 'Anna Sonne', relation: 'Mutter', details: [], sources: ['Blatt „Stammdaten“, Zeile 2', 'Blatt „Eltern“, Zeile 2'] }]],
      ['ok', 3, [
        { name: 'Mond', relation: 'Mutter', details: [], sources: ['Blatt „Stammdaten“, Zeile 3'] },
        { name: 'Mond', relation: 'Vater', details: [], sources: ['Blatt „Eltern“, Zeile 3'] },
        { name: 'Mond', relation: 'Mutter', details: [], sources: ['Blatt „Eltern“, Zeile 4'] },
      ]],
    ])
    commit(input(main, parents), [0, 1])
    const [mia, ben] = created()
    expect(mia!.contacts.map(contact => [contact.name, contact.relation, contact.phoneHome, contact.phoneMobile, contact.mayPickUp])).toEqual([
      ['Anna Sonne', 'Mutter', '06221 1', '0170 1', true],
    ])
    expect(ben!.contacts.map(contact => [contact.name, contact.relation, contact.mayPickUp])).toEqual([['Mond', 'Mutter', false], ['Mond', 'Vater', false], ['Mond', 'Mutter', true]])
    // The relation the heading implies („Mutter“) against another one: a conflict, not a silent „Vater“.
    const father = { ...parents, rows: [['7', 'Anna Sonne', 'Vater', '', '']], lines: [2] }
    expect(preview(input(main, father)).rows[0]!.problems).toEqual([
      'Bezugsperson „Anna Sonne“: Beziehung „Mutter“ (Blatt „Stammdaten“, Zeile 2) und „Vater“ (Blatt „Eltern“, Zeile 2) sind verschieden',
    ])
  })

  it('notes at a child the skipped rows that named it, and lists at most 200 skipped rows (counting all)', () => {
    const health = sheet('Gesundheit', [['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geburtsdatum', 'birthDate'], ['Allergien', 'allergies']], [
      ['Mia', 'Sonne', '04.05.2021', 'Nüsse'], ['Ben', 'Mond', '10.01.2022', 'Ei'],
    ])
    const numbers = sheet('Notizen', [['Kind-Nr.', 'childNumber'], ['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Notiz', 'note']], [['9', 'Mia', 'Sonne', 'x']])
    const result = preview(input(MAIN, health, numbers))
    expect(result.rows.map(row => [row.name, row.filled, row.notes])).toEqual([
      ['Mia Sonne', [], ['Blatt „Gesundheit“, Zeile 2 hat ein anderes Geburtsdatum – nicht übernommen']],
      ['Ben Mond', ['Allergien'], []],
      ['Lea Stern', [], ['Blatt „Notizen“, Zeile 2 hat die Kind-Nummer, aber den Namen Mia Sonne – nicht übernommen']],
    ])
    const unknown = sheet('Eltern', [['Kind-Nr.', 'childNumber'], ['Name', 'contact1.name']], Array.from({ length: 250 }, (_, index) => [`${100 + index}`, 'Eva Wind']))
    const many = preview(input(MAIN, unknown))
    expect([many.skipped.length, many.skippedCount, many.skipped[199]!.line]).toEqual([200, 250, 201])
  })

  it('takes „Mama / Papa“ behind a ja: from the consent column („ja (Mama)“, „beide“) or a column per parent', async () => {
    const contact = questionId(db, 1, 'whatsappContact')
    const photos = questionId(db, 1, 'whatsappPhotos')
    // The file's suggestion: „Fotos WhatsApp Mama“ is the tick of that question; Sonnencreme asks no parents.
    const file = await readChildImportFile(db, OFFICE, 1, {
      filename: 'k.xlsx',
      data: testWorkbook([{ name: 'Kinder', rows: [['Vorname', 'Nachname', 'Geburtsdatum', 'Kontakt WhatsApp', 'Fotos WhatsApp', 'Fotos WhatsApp Mama', 'Kontakt WhatsApp (Papa)'], ['Mia', 'Sonne', '03.05.2021']] }]),
    }, NOW)
    expect(file.sheets[0]!.mapping).toEqual(['firstName', 'lastName', 'birthDate', `consent:${contact}`, `consent:${photos}`, `consent:${photos}:mother`, `consent:${contact}:father`])
    expect(file.fields.filter(field => field.key.endsWith(':mother')).map(field => field.label)).toEqual(['Einwilligung: Kontakt WhatsApp: Mama', 'Einwilligung: Fotos WhatsApp: Mama'])

    const main = sheet('Kinder', [
      ['Vorname', 'firstName'], ['Nachname', 'lastName'], ['Geburtsdatum', 'birthDate'], ['Eintritt', 'entryDate'],
      ['Kontakt WhatsApp', `consent:${contact}`], ['Fotos WhatsApp', `consent:${photos}`], ['Fotos WhatsApp Mama', `consent:${photos}:mother`],
      ['Fotos WhatsApp Papa', `consent:${photos}:father`], ['Sonnencreme', `consent:${sunscreen}`],
    ], [
      ['Mia', 'Sonne', '03.05.2021', '01.09.2024', 'ja (Mama, Papa)', 'ja', 'x'],
      ['Ben', 'Mond', '10.01.2022', '01.09.2024', 'Papa', '', '', '✓', 'ja'],
      ['Lea', 'Stern', '02.02.2021', '01.09.2024', 'beide', 'nein'],
      ['Ida', 'Berg', '01.02.2022', '01.09.2024', 'nein', 'nein', 'x'],
      ['Kai', 'Wind', '01.01.2022', '01.09.2024', 'nein (Mama)', 'ja', 'vielleicht'],
      ['Tom', 'Tal', '01.03.2022', '01.09.2024', '', '', '', '', 'ja (Mama)'],
    ])
    const rows = preview(input(main)).rows
    expect(rows.map(row => [row.name, row.status, row.problems, row.filled])).toEqual([
      ['Mia Sonne', 'ok', [], ['2 Einwilligungen', 'Kontakt WhatsApp: ja (Mama, Papa)', 'Fotos WhatsApp: ja (Mama)']],
      ['Ben Mond', 'ok', [], ['3 Einwilligungen', 'Kontakt WhatsApp: ja (Papa)', 'Fotos WhatsApp: ja (Papa)']],
      ['Lea Stern', 'ok', [], ['2 Einwilligungen', 'Kontakt WhatsApp: ja (Mama, Papa)']],
      ['Ida Berg', 'error', ['Einwilligung „Fotos WhatsApp“: Mama / Papa nur bei ja (hier steht „nein“)'], ['1 Einwilligung']],
      ['Kai Wind', 'error', [
        'Einwilligung „Kontakt WhatsApp“ „nein (Mama)“: bitte ja oder nein (bei ja auch mit Mama / Papa)',
        'Einwilligung: Fotos WhatsApp: Mama „vielleicht“: bitte ja oder leer',
      ], []],
      ['Tom Tal', 'error', ['Einwilligung „Sonnenschutz“ „ja (Mama)“: Mama / Papa wird bei dieser Frage nicht gefragt (einschaltbar unter Einstellungen → Kinder → Einwilligungen)'], []],
    ])
    commit(input(main), [0, 1, 2])
    const [mia, ben, lea] = created()
    expect([mia!.consents[contact], mia!.consents[photos], mia!.consentParents]).toEqual([
      true, true, { [contact]: { mother: true, father: true }, [photos]: { mother: true, father: false } },
    ])
    expect([ben!.consents[contact], ben!.consents[photos], ben!.consents[sunscreen], ben!.consentParents]).toEqual([
      true, true, true, { [contact]: { mother: false, father: true }, [photos]: { mother: false, father: true } },
    ])
    expect([lea!.consents[photos], lea!.consentParents]).toEqual([false, { [contact]: { mother: true, father: true } }])
    // A „nein“ in a parent's column against that parent in the answer: red, both places; „?“ is a doubt; the column's
    // own parent word ticks it, the other parent's does not.
    const doubts = sheet('Kinder', main.headings.map((heading, at): [string, string | null] => [heading, main.mapping[at]!]), [
      ['Mia', 'Sonne', '03.05.2021', '01.09.2024', '', 'ja (Mama, Papa)', '', 'nein'],
      ['Ben', 'Mond', '10.01.2022', '01.09.2024', 'ja?', 'ja', 'Mama?'],
      ['Lea', 'Stern', '02.02.2021', '01.09.2024', '', '', 'Mama', 'Mama', 'x?'],
      ['Ida', 'Berg', '01.02.2022', '01.09.2024', '', 'ja (Mama)', '', 'nein'],
    ])
    expect(preview(input(doubts)).rows.map(row => [row.name, row.problems, row.status === 'ok' ? row.filled : []])).toEqual([
      ['Mia Sonne', ['Einwilligung „Fotos WhatsApp“: Papa „nein“ (Blatt „Kinder“, Zeile 2) und „ja (Mama, Papa)“ (Blatt „Kinder“, Zeile 2) widersprechen sich'], []],
      ['Ben Mond', [
        'Einwilligung „Kontakt WhatsApp“ „ja?“: unklar – bitte ja oder nein (bei ja auch mit Mama / Papa)',
        'Einwilligung: Fotos WhatsApp: Mama „Mama?“: unklar – bitte ja oder leer',
      ], []],
      ['Lea Stern', [
        'Einwilligung: Fotos WhatsApp: Papa „Mama“: bitte ja oder leer',
        'Einwilligung „Sonnenschutz“ „x?“: unklar – bitte ja oder nein',
      ], []],
      // „nein“ for Papa where the answer names only Mama: no contradiction.
      ['Ida Berg', [], ['1 Einwilligung', 'Fotos WhatsApp: ja (Mama)']],
    ])
    const own = { ...doubts, rows: [['Kai', 'Wind', '01.01.2022', '01.09.2024', '', '', 'Mama', 'Papa', '']], lines: [2] }
    expect(preview(input(own)).rows[0]).toMatchObject({ status: 'ok', filled: ['1 Einwilligung', 'Fotos WhatsApp: ja (Mama, Papa)'] })
    // A tick column of a question that asks no parents is no field.
    const wrong = { ...main, mapping: main.mapping.map(field => (field === `consent:${photos}:father` ? `consent:${sunscreen}:father` : field)) }
    expect(failure(() => preview(input(wrong)))).toEqual({ status: 400, code: 'child_import_mapping_invalid' })
  })

  it('leaves rows with only a Kind-Nummer out on every sheet; a row for such a child says so', () => {
    const main = { ...MAIN, rows: [...MAIN.rows, ['12', '', '', '', ''], ['13', '', '', '', '']], lines: [2, 3, 4, 5, 6] }
    const parents = { ...PARENTS, rows: [...PARENTS.rows.slice(0, 5), ['8', '', '', '', '', ''], ['99', '', '', '-', '', '']], lines: [2, 3, 4, 5, 6, 7, 8] }
    const result = preview(input(main, parents))
    expect(result.rows.map(row => row.line)).toEqual([2, 3, 4])
    expect(result.emptyRows).toBe(4)
    expect(result.skipped).toEqual([{ sheet: 'Eltern', line: 6, kind: 'none', reason: 'Kind-Nummer „12“ steht im Hauptblatt ohne weitere Angaben' }])
  })

  it('gives each parent the address of the „Eltern“ sheet, not the child', async () => {
    const file = await readChildImportFile(db, OFFICE, 1, {
      filename: 'k.xlsx',
      data: testWorkbook([
        { name: 'Stammdaten', rows: [['Kind-Nr.', 'Vorname', 'Nachname', 'Geburtsdatum'], [7, 'Mia', 'Sonne', '03.05.2021']] },
        { name: 'Eltern', rows: [['Kind-Nr.', 'Name', 'Straße', 'Hausnr.', 'PLZ', 'Ort'], [7, 'Anna Sonne', 'Ringweg', '3', '69124', 'Heidelberg'], [7, 'Bernd Sonne', 'Hauptstr.', '1', '69123', 'Heidelberg']] },
      ]),
    }, NOW)
    commit({ sheets: file.sheets.map(({ name, headings, rows, lines, mapping }) => ({ name, headings, rows, lines, mapping })), main: 0 }, [0])
    const [mia] = created()
    expect(mia!.master.address).toBe('')
    expect(mia!.contacts.map(contact => contact.address)).toEqual(['Ringweg 3, 69124 Heidelberg', 'Hauptstr. 1, 69123 Heidelberg'])
  })

  it('remembers no value of a sheet without a heading row, and removes one kept earlier when a file is read or an import saved', async () => {
    const account = sheet('Konto', [['12', 'childNumber'], ['DE89370400440532013000', 'iban'], ['Lastschrift', 'paymentMethod'], ['Anna Sonne', 'accountHolder']], [])
    const names = sheet('Kontakte', [['7', 'childNumber'], ['Anna Stelter', 'contact1.name'], ['Mutter', 'contact1.relation']], [])
    commit(input(MAIN, account, names), [0])
    const stored = () => readSetting(db, 'child_import_mapping:1')!
    expect(stored()).not.toMatch(/de89|anna|sonne|stelter|lastschrift/i)
    expect(rememberedMapping(db, 1)).toMatchObject({ vorname: 'firstName', eintritt: 'entryDate' })
    const leaked = JSON.stringify([['de89370400440532013000', 'iban'], ['annasonne', 'accountHolder'], ['bezugspersonenblatt|annastelter', 'contact1.name'], ['iban', 'iban'], ['name', '-']])
    writeSetting(db, 'child_import_mapping:1', leaked)
    expect(rememberedMapping(db, 1)).toEqual({ iban: 'iban', name: '' })
    await readChildImportFile(db, OFFICE, 1, { filename: 'neu.csv', data: Buffer.from('Vorname;Name\nIda;Berg\n') }, NOW)
    expect(JSON.parse(stored())).toEqual([['iban', 'iban'], ['name', '-']])
    writeSetting(db, 'child_import_mapping:1', leaked)
    commit(input(MAIN), [1])
    expect(stored()).not.toMatch(/de89|anna|sonne|stelter/i)
  })

  it('remembers the assignment by heading – a sheet of Bezugspersonen apart –, never a sheet\'s name, and suggests it next time', async () => {
    // A key with a sheet's name (as a version before kept it) is dropped.
    writeSetting(db, 'child_import_mapping:1', JSON.stringify([['miasonne|vorname', 'firstName'], ['rufname', 'firstName']]))
    commit(input(MAIN, PARENTS), [0])
    const stored = rememberedMapping(db, 1)
    expect(stored).toMatchObject({
      kindnr: 'childNumber', vorname: 'firstName', rufname: 'firstName',
      'bezugspersonenblatt|kindnr': 'childNumber', 'bezugspersonenblatt|name': 'contact1.name', 'bezugspersonenblatt|telefon': 'contact1.phoneHome',
    })
    // The Hauptblatt's „Name“ is not the parents' sheet's.
    expect(stored).not.toHaveProperty('name')
    expect(readSetting(db, 'child_import_mapping:1')).not.toMatch(/sonne|stammdaten|eltern/i)
    const next = await readChildImportFile(db, OFFICE, 1, {
      filename: 'neu.xlsx',
      data: testWorkbook([
        { name: 'Stammdaten', rows: [['Vorname', 'Nachname', 'Geburtsdatum', 'Kind-Nr.'], ['Kai', 'Wind', '01.01.2022', 1]] },
        { name: 'ELTERN', rows: [['Telefon', 'Kind-Nr.', 'Name', 'Beziehung'], ['0170', 1, 'Eva Wind', 'Mutter']] },
        { name: 'Sonstiges', rows: [['Name', 'Telefon'], ['Kai Wind', '0170']] },
      ]),
    }, NOW)
    expect(next.sheets.map(entry => [entry.mapping, entry.remembered])).toEqual([
      [['firstName', 'lastName', 'birthDate', 'childNumber'], true],
      [['contact1.phoneHome', 'childNumber', 'contact1.name', 'contact1.relation'], true],
      // Not a sheet of Bezugspersonen, not remembered: „Name“ is the child's.
      [['fullName', null], false],
    ])
    // A sheet named after a child – alone, or as a sheet of Bezugspersonen besides another – leaves no trace of its name.
    addChild(db, 1, { firstName: 'X', lastName: 'Y', birthDate: '2020-01-01' })
    commit(input(sheet('Mia Sonne', [['Rufname', 'firstName'], ['Familienname', 'lastName'], ['Geboren', 'birthDate']], [['Ida', 'Berg', '01.02.2022']])), [0])
    commit(input(MAIN, { ...PARENTS, name: 'Eltern von Ben Mond' }), [1])
    expect(rememberedMapping(db, 1)).toMatchObject({ familienname: 'lastName', 'bezugspersonenblatt|beziehung': 'contact1.relation' })
    expect(Object.keys(rememberedMapping(db, 1)).every(key => !/mia|sonne|ben|mond|eltern/.test(key))).toBe(true)
  })
})
