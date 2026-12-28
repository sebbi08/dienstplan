import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, childConsentChanges, children, facilities } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { ServiceError } from '../../server/lib/errors'
import { createCareType } from '../../server/services/careTypes'
import { commitChildImport, previewChildImport, readChildImportFile, rememberedMapping } from '../../server/services/childImport'
import { getChild } from '../../server/services/children'
import type { ChildImportInput } from '../../shared/domain/childImport'
import { addChild, addFacility, addGroup, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'
import { questionId } from '../helpers/consents'
import { testXlsx } from '../helpers/xlsx'

/**
 * „Kinder übernehmen“ (server/services/childImport.ts): reading CSV and Excel files into the table, the preview's
 * checks (errors, duplicates, the services' own refusals – without writing anything) and the import in one transaction
 * with Bezugspersonen, Gesundheit and Einwilligungen; another facility is never touched.
 */
const NOW = new Date('2026-12-28T09:00:00.000Z')
const TODAY = '2026-12-28'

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

const csv = (text: string, filename = 'kinder.csv') => ({ data: Buffer.from(text, 'utf8'), filename })

describe('reading the file', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  it('reads a semicolon CSV from Excel: BOM, CRLF, quotes, a title line above the headings, empty lines', () => {
    const file = readChildImportFile(db, 1, csv(
      '\uFEFFKinderliste 2026;;\r\n\r\nVorname;Nachname;Geburtsdatum;Notiz\r\nMia;Sonne;03.05.2021;"Nüsse; ""Milch""\r\nzweite Zeile"\r\n;;;\r\nBen;Mond;4.5.2021;\r\n',
    ))
    expect(file.headings).toEqual(['Vorname', 'Nachname', 'Geburtsdatum', 'Notiz'])
    expect(file.rows).toEqual([['Mia', 'Sonne', '03.05.2021', 'Nüsse; "Milch"\r\nzweite Zeile'], ['Ben', 'Mond', '4.5.2021', '']])
    expect(file.mapping).toEqual(['firstName', 'lastName', 'birthDate', 'note'])
    expect(file.remembered).toBe(false)
    expect(file.fields.some(field => field.key === `consent:${questionId(db, 1, 'mayApplySunscreen')}`)).toBe(true)
  })

  it('reads a comma CSV (CSV UTF-8) and Windows-1252, skips Excel\'s „sep=“ line and names columns without heading', () => {
    expect(readChildImportFile(db, 1, csv('Vorname,Nachname,,Geburtsdatum\nMia,Sonne,x,2021-05-03\n')).headings)
      .toEqual(['Vorname', 'Nachname', 'Spalte C', 'Geburtsdatum'])
    expect(readChildImportFile(db, 1, csv('sep=;\nVorname;Nachname\nMia;Sonne\n')).headings).toEqual(['Vorname', 'Nachname'])
    const latin = Buffer.concat([Buffer.from('Vorname;Stra'), Buffer.from([0xDF]), Buffer.from('e\nJ'), Buffer.from([0xF6]), Buffer.from('rg;Hauptstr. 1\n')])
    const file = readChildImportFile(db, 1, { data: latin, filename: 'KINDER.CSV' })
    expect(file.headings).toEqual(['Vorname', 'Straße'])
    expect(file.rows).toEqual([['Jörg', 'Hauptstr. 1']])
  })

  it('reads an Excel file with its row numbers and turns date cells into dates', () => {
    const file = readChildImportFile(db, 1, {
      data: testXlsx([['Vorname', 'Nachname', 'Geb.-Datum'], [null], ['Mia', 'Sonne', { n: 44319, s: 1 }]]), filename: 'C:\\Listen\\kinder.xlsx',
    })
    expect(file).toMatchObject({
      fileName: 'kinder.xlsx', headings: ['Vorname', 'Nachname', 'Geb.-Datum'], rows: [['Mia', 'Sonne', '2021-05-03']], lines: [3],
      mapping: ['firstName', 'lastName', 'birthDate'],
    })
  })

  it('refuses old Excel files, other files, too large files and files without children', () => {
    const ole = Buffer.concat([Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), Buffer.alloc(100)])
    expect(failure(() => readChildImportFile(db, 1, { data: ole, filename: 'kinder.xls' }))).toEqual({ status: 400, code: 'child_import_file_xls' })
    expect(failure(() => readChildImportFile(db, 1, { data: Buffer.from('%PDF-1.7'), filename: 'kinder.pdf' }))).toEqual({ status: 400, code: 'child_import_file_type' })
    expect(failure(() => readChildImportFile(db, 1, { data: Buffer.from('a\u0000b'), filename: 'kinder.csv' }))).toEqual({ status: 400, code: 'child_import_file_type' })
    expect(failure(() => readChildImportFile(db, 1, { data: Buffer.alloc(5 * 1024 * 1024 + 1, 0x41), filename: 'kinder.csv' })))
      .toEqual({ status: 413, code: 'child_import_file_too_large' })
    expect(failure(() => readChildImportFile(db, 1, csv('Vorname;Nachname\n')))).toEqual({ status: 422, code: 'child_import_no_rows' })
    expect(failure(() => readChildImportFile(db, 1, csv('')))).toEqual({ status: 422, code: 'child_import_no_rows' })
  })

  it('refuses more than 2000 children, more than 100 columns and an overlong cell', () => {
    const many = `Vorname;Nachname\n${'Mia;Sonne\n'.repeat(2001)}`
    expect(failure(() => readChildImportFile(db, 1, csv(many)))).toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 2000 } })
    const wide = `${Array.from({ length: 101 }, (_, index) => `S${index}`).join(';')}\nx\n`
    expect(failure(() => readChildImportFile(db, 1, csv(wide)))).toEqual({ status: 413, code: 'child_import_too_many_columns', details: { max: 100 } })
    expect(failure(() => readChildImportFile(db, 1, csv(`Vorname;Notiz\nMia;${'x'.repeat(2001)}\n`))))
      .toEqual({ status: 413, code: 'child_import_cell_too_long', details: { line: 2, max: 2000 } })
    const xlsxRows = [['Vorname', 'Nachname'], ...Array.from({ length: 2010 }, () => ['Mia', 'Sonne'])]
    expect(failure(() => readChildImportFile(db, 1, { data: testXlsx(xlsxRows), filename: 'k.xlsx' })))
      .toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 2000 } })
  })
})

describe('checking and creating children', () => {
  let db: Db
  let admin: ChildActor
  let bears: number
  let fullDay: number
  let sunscreen: number
  let photos: number
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    bears = addGroup(db, 1, 'Bären')
    fullDay = createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 }).id
    sunscreen = questionId(db, 1, 'mayApplySunscreen')
    photos = questionId(db, 1, 'photosDisplay')
  })

  const HEADINGS = [
    'Vorname', 'Nachname', 'Geburtsdatum', 'Geschlecht', 'Straße', 'PLZ', 'Ort', 'Gruppe', 'Betreuungsform', 'Eintritt',
    'Mutter', 'Tel. Mutter', 'E-Mail Mutter', 'Abholberechtigt Mutter', 'Vater', 'Handy Vater', 'Allergien', 'Masernschutz',
    'Sonnenschutz', 'Fotos aufhängen',
  ]
  const MAPPING = [
    'firstName', 'lastName', 'birthDate', 'gender', 'street', 'zip', 'city', 'group', 'careType', 'entryDate',
    'contact1.name', 'contact1.phoneHome', 'contact1.email', 'contact1.mayPickUp', 'contact2.name', 'contact2.phoneMobile',
    'allergies', 'measlesProof',
  ]
  const input = (rows: string[][], extra: Partial<ChildImportInput> = {}): ChildImportInput => ({
    headings: HEADINGS, rows: rows.map(row => [...row, ...Array(HEADINGS.length - row.length).fill('')]),
    mapping: [...MAPPING, `consent:${sunscreen}`, `consent:${photos}`], ...extra,
  })
  const MIA = ['Mia', 'Sonne', '03.05.2021', 'w', 'Hauptstr. 1', '69123', 'Heidelberg', 'bären', 'GANZTAGS', '01.09.2024',
    'Anna Sonne', '06221 1', 'anna@example.org', 'ja', 'Bernd Sonne', '0170 2', 'Nüsse', '12.03.2022', 'ja', 'nein']
  const BEN = ['Ben', 'Mond', '2022-01-10', 'm', '', '', '', '', '', '2025-09-01']
  const preview = (data: ChildImportInput) => previewChildImport(db, admin, 1, data, NOW)
  const commit = (data: ChildImportInput, include: number[]) => commitChildImport(db, admin, 1, { ...data, include }, NOW)
  const childCount = () => db.select().from(children).all().length

  it('previews: errors in red with their reasons, duplicates yellow, the rest to create – and writes nothing', () => {
    addChild(db, 1, { firstName: 'Lea', lastName: 'Stern', birthDate: '2021-02-02' })
    addChild(db, 1, { firstName: 'Old', lastName: 'Archiv', birthDate: '2019-01-01', leftOn: '2024-07-31' })
    addChild(db, 1, { firstName: 'Wait', lastName: 'Liste', birthDate: '2024-01-01', admissionStatus: 'waitlist', entryDate: null })
    const before = childCount()
    const result = preview(input([
      MIA,
      ['', 'Ohne', '01.01.2021'],
      ['Kai', 'Datum', '31.02.2021'],
      ['Zukunft', 'Kind', '01.01.2030'],
      ['Gru', 'Ppe', '01.01.2021', 'divers', '', '', '', 'Füchse', 'Halbtags'],
      ['Ja', 'Nein', '01.01.2021', '', '', '', '', '', '', '', '', '0170', '', 'vielleicht'],
      ['lea', 'STERN', '2021-02-02'],
      ['Old', 'Archiv', '01.01.2019'],
      ['Wait', 'Liste', '01.01.2024'],
      BEN,
      ['Ben', 'Mond', '10.01.2022'],
      ['Ohne', 'Geburtsdatum', ''],
    ], { lines: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }))
    expect(result.rows.map(row => [row.line, row.status, row.problems])).toEqual([
      [2, 'ok', []],
      [3, 'error', ['Vorname fehlt']],
      [4, 'error', ['Geburtsdatum „31.02.2021“ ist kein Datum']],
      [5, 'error', ['Geburtsdatum liegt in der Zukunft']],
      [6, 'error', [
        'Geschlecht „divers“: bitte Mädchen oder Junge (auch w oder m)', 'Gruppe „Füchse“ gibt es in dieser Einrichtung nicht',
        'Betreuungsform „Halbtags“ gibt es in dieser Einrichtung nicht',
      ]],
      [7, 'error', ['Bezugsperson 1: Name fehlt', 'Bezugsperson 1: Abholberechtigt „vielleicht“: bitte ja oder nein']],
      [8, 'duplicate', ['Gibt es schon in dieser Einrichtung (gleicher Name und Geburtsdatum) – wird nicht angelegt']],
      [9, 'duplicate', ['Gibt es schon in dieser Einrichtung (gleicher Name und Geburtsdatum) – wird nicht angelegt']],
      [10, 'duplicate', ['Gibt es schon in dieser Einrichtung (gleicher Name und Geburtsdatum) – wird nicht angelegt']],
      [11, 'ok', []],
      [12, 'duplicate', ['Steht schon in Zeile 11 der Liste – wird nur einmal angelegt']],
      [13, 'error', ['Geburtsdatum fehlt']],
    ])
    expect(result.rows[0]).toMatchObject({ index: 0, name: 'Mia Sonne', birthDate: '2021-05-03', group: 'bären', contacts: 2 })
    expect(childCount()).toBe(before)
    expect(db.select().from(childConsentChanges).all()).toEqual([])
    expect(db.select().from(accessLog).all()).toEqual([])
  })

  it('previews what the services would refuse: a child whose school start has passed while the automatic leaving is on', () => {
    db.update(facilities).set({ autoLeaveSchoolChildren: true }).where(eq(facilities.id, 1)).run()
    const result = preview(input([['Schul', 'Kind', '01.03.2020', '', '', '', '', '', '', '01.09.2023'], BEN]))
    expect(result.rows.map(row => [row.status, row.problems])).toEqual([
      ['error', ['Würde sofort automatisch abgemeldet, weil der Schulstart schon erreicht ist']],
      ['ok', []],
    ])
    expect(childCount()).toBe(0)
  })

  it('creates the chosen children with Bezugspersonen, Gesundheit and Einwilligungen, as „Kind anlegen“ does', () => {
    const data = input([MIA, BEN, ['Ohne', 'Haken', '2022-02-02']])
    expect(commit(data, [0, 1])).toEqual({ created: 2 })
    const rows = db.select().from(children).all()
    expect(rows.map(row => `${row.firstName} ${row.lastName}`)).toEqual(['Mia Sonne', 'Ben Mond'])
    const mia = getChild(db, admin, rows[0]!.id, TODAY)
    expect(mia.master).toMatchObject({
      firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-03', gender: 'girl', address: 'Hauptstr. 1, 69123 Heidelberg',
      groupId: bears, careTypeId: fullDay, entryDate: '2024-09-01', admissionStatus: 'contract', note: '',
    })
    expect(mia.contacts).toEqual([
      expect.objectContaining({
        name: 'Anna Sonne', relation: 'Mutter', phoneHome: '06221 1', mayPickUp: true, isGuardian: false, note: 'E-Mail: anna@example.org',
      }),
      expect.objectContaining({ name: 'Bernd Sonne', relation: 'Vater', phoneMobile: '0170 2', mayPickUp: false }),
    ])
    expect(mia.health).toMatchObject({ allergies: 'Nüsse', measlesProof: true, measlesProofDate: '2022-03-12' })
    expect(mia.consents[sunscreen]).toBe(true)
    expect(mia.consents[photos]).toBe(false)
    expect(mia.stamps.master.updatedBy).toBe('leitung')
    expect(mia.stamps.contacts.updatedBy).toBe('leitung')
    const ben = getChild(db, admin, rows[1]!.id, TODAY)
    expect(ben.master).toMatchObject({ gender: 'boy', groupId: null, careTypeId: null })
    expect(ben.contacts).toEqual([])
    // Without health columns filled the section stays untouched.
    expect(ben.health).toMatchObject({ allergies: '', measlesProof: null })
    expect(ben.stamps.health.updatedAt).toBeNull()
    // The consent answers keep their history like answers given in the record.
    expect(db.select().from(childConsentChanges).all().filter(change => change.childId === mia.id)).toHaveLength(2)
  })

  it('splits a single name column and remembers the assignment for the next file of the facility', () => {
    const data: ChildImportInput = {
      headings: ['Name Kind', 'Geb.', 'Lieblingsessen', 'Gruppe'], rows: [['Sonne, Mia', '03.05.2021', 'Nudeln', 'Bären']],
      mapping: ['fullName', 'birthDate', null, 'group'],
    }
    expect(commit(data, [0])).toEqual({ created: 1 })
    expect(db.select().from(children).get()).toMatchObject({ firstName: 'Mia', lastName: 'Sonne', groupId: bears })
    expect(rememberedMapping(db, 1)).toEqual({ namekind: 'fullName', geb: 'birthDate', lieblingsessen: '', gruppe: 'group' })
    const next = readChildImportFile(db, 1, csv('Gruppe;Name Kind;Lieblingsessen;Geb.\nBären;Mond, Ben;Reis;2022-01-10\n'))
    expect(next).toMatchObject({ mapping: ['group', 'fullName', null, 'birthDate'], remembered: true })
    // Another facility has its own memory.
    expect(rememberedMapping(db, addFacility(db, 'Krippe'))).toEqual({})
  })

  it('undoes the whole import when a chosen row cannot be created, and names the row', () => {
    const data = input([MIA, BEN, ['', 'Fehler', '2021-01-01']], { lines: [2, 3, 4] })
    expect(failure(() => commit(data, [0, 1, 2]))).toEqual({
      status: 409, code: 'child_import_row_failed', details: { line: 4, reason: 'Vorname fehlt' },
    })
    expect(childCount()).toBe(0)
    expect(rememberedMapping(db, 1)).toEqual({})
    // A refusal of a service inside the transaction undoes the rows before it too.
    db.update(facilities).set({ autoLeaveSchoolChildren: true }).where(eq(facilities.id, 1)).run()
    const late = input([MIA, ['Schul', 'Kind', '01.03.2020', '', '', '', '', '', '', '01.09.2023']])
    expect(failure(() => commit(late, [0, 1]))).toEqual({
      status: 409, code: 'child_import_row_failed', details: { line: 3, reason: 'Würde sofort automatisch abgemeldet, weil der Schulstart schon erreicht ist' },
    })
    expect(childCount()).toBe(0)
    // A duplicate chosen anyway (the page offers no tick for it).
    addChild(db, 1, { firstName: 'Ben', lastName: 'Mond', birthDate: '2022-01-10' })
    expect(failure(() => commit(input([MIA, BEN]), [0, 1]))?.code).toBe('child_import_row_failed')
    expect(childCount()).toBe(1)
  })

  it('refuses an empty choice, rows out of range and an assignment that is not valid or incomplete', () => {
    const data = input([MIA])
    expect(failure(() => commit(data, []))).toEqual({ status: 400, code: 'child_import_nothing' })
    expect(failure(() => commit(data, [5]))).toEqual({ status: 400, code: 'invalid_input' })
    const twice = [...data.mapping]
    twice[1] = 'firstName'
    expect(failure(() => preview({ ...data, mapping: twice }))).toEqual({ status: 400, code: 'child_import_mapping_invalid' })
    const unknown = [...data.mapping]
    unknown[4] = 'leftOn'
    expect(failure(() => preview({ ...data, mapping: unknown }))).toEqual({ status: 400, code: 'child_import_mapping_invalid' })
    const noBirth = data.mapping.map(field => (field === 'birthDate' ? null : field))
    expect(failure(() => preview({ ...data, mapping: noBirth }))).toEqual({ status: 400, code: 'child_import_mapping_incomplete' })
    expect(failure(() => preview({ ...data, rows: [['Mia']] }))).toEqual({ status: 400, code: 'invalid_input' })
    expect(childCount()).toBe(0)
  })

  it('never touches another facility: its groups and consent questions are unknown here, its children are no duplicates', () => {
    const other = addFacility(db, 'Krippe')
    addGroup(db, other, 'Füchse')
    addChild(db, other, { firstName: 'Ben', lastName: 'Mond', birthDate: '2022-01-10' })
    const foreignQuestion = questionId(db, other, 'mayApplySunscreen')
    const result = preview(input([BEN, ['Fuchs', 'Kind', '2021-01-01', '', '', '', '', 'Füchse']]))
    expect(result.rows.map(row => row.status)).toEqual(['ok', 'error'])
    const foreign = input([BEN])
    foreign.mapping[18] = `consent:${foreignQuestion}`
    expect(failure(() => preview(foreign))).toEqual({ status: 400, code: 'child_import_mapping_invalid' })
    expect(commit(input([BEN]), [0])).toEqual({ created: 1 })
    expect(db.select().from(children).where(eq(children.facilityId, other)).all()).toHaveLength(1)
    expect(db.select().from(children).where(eq(children.facilityId, 1)).all()).toHaveLength(1)
  })
})
