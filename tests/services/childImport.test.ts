import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { accessLog, childConsentChanges, children, facilities } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { ServiceError } from '../../server/lib/errors'
import { createCareType } from '../../server/services/careTypes'
import { commitChildImport, previewChildImport, readChildImportFile, rememberedMapping } from '../../server/services/childImport'
import { getChild } from '../../server/services/children'
import { headingLooksLikeValue, withFirstRowAsChild, type ChildImportInput } from '../../shared/domain/childImport'
import { addChild, addFacility, addGroup, addUser, asChildViewer, createTestDb, permissionsOf } from '../helpers/fixtures'
import { readSetting, writeSetting } from '../../server/services/appSettings'
import { questionId } from '../helpers/consents'
import { testXlsx } from '../helpers/xlsx'

/**
 * „Kinder übernehmen“ (server/services/childImport.ts): reading CSV and Excel files into the table, the preview's
 * checks (errors, duplicates, the services' own refusals – without writing anything) and the import in one transaction
 * with Bezugspersonen, Gesundheit and Einwilligungen; another facility is never touched.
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

const csv = (text: string, filename = 'kinder.csv') => ({ data: Buffer.from(text, 'utf8'), filename })

describe('reading the file', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  it('reads a semicolon CSV from Excel: BOM, CRLF, quotes, a title line above the headings, empty lines', async () => {
    const read = await readChildImportFile(db, OFFICE, 1, csv(
      '\uFEFFKinderliste 2026;;\r\n\r\nVorname;Nachname;Geburtsdatum;Notiz\r\nMia;Sonne;03.05.2021;"Nüsse; ""Milch""\r\nzweite Zeile"\r\n;;;\r\nBen;Mond;4.5.2021;\r\n',
    ))
    // A CSV file is one sheet, named after the file.
    expect(read).toMatchObject({ fileName: 'kinder.csv', workbook: false })
    expect(read.sheets.map(sheet => [sheet.name, sheet.hidden, sheet.unusable])).toEqual([['kinder', false, null]])
    const file = read.sheets[0]!
    expect(file.headings).toEqual(['Vorname', 'Nachname', 'Geburtsdatum', 'Notiz'])
    expect(file.rows).toEqual([['Mia', 'Sonne', '03.05.2021', 'Nüsse; "Milch"\r\nzweite Zeile'], ['Ben', 'Mond', '4.5.2021', '']])
    expect(file.mapping).toEqual(['firstName', 'lastName', 'birthDate', 'note'])
    expect(file.remembered).toBe(false)
    expect(read.fields.some(field => field.key === `consent:${questionId(db, 1, 'mayApplySunscreen')}`)).toBe(true)
  })

  it('reads a comma CSV (CSV UTF-8) and Windows-1252, skips Excel\'s „sep=“ line and names columns without heading', async () => {
    expect((await readChildImportFile(db, OFFICE, 1, csv('Vorname,Nachname,,Geburtsdatum\nMia,Sonne,x,2021-05-03\n'))).sheets[0]!.headings)
      .toEqual(['Vorname', 'Nachname', 'Spalte C', 'Geburtsdatum'])
    expect((await readChildImportFile(db, OFFICE, 1, csv('sep=;\nVorname;Nachname\nMia;Sonne\n'))).sheets[0]!.headings).toEqual(['Vorname', 'Nachname'])
    const latin = Buffer.concat([Buffer.from('Vorname;Stra'), Buffer.from([0xDF]), Buffer.from('e\nJ'), Buffer.from([0xF6]), Buffer.from('rg;Hauptstr. 1\n')])
    const file = (await readChildImportFile(db, OFFICE, 1, { data: latin, filename: 'KINDER.CSV' })).sheets[0]!
    expect(file.headings).toEqual(['Vorname', 'Straße'])
    expect(file.rows).toEqual([['Jörg', 'Hauptstr. 1']])
  })

  it('reads an Excel file with its row numbers and turns date cells into dates', async () => {
    const file = await readChildImportFile(db, OFFICE, 1, {
      data: testXlsx([['Vorname', 'Nachname', 'Geb.-Datum'], [null], ['Mia', 'Sonne', { n: 44319, s: 1 }]]), filename: 'C:\\Listen\\kinder.xlsx',
    })
    expect(file).toMatchObject({ fileName: 'kinder.xlsx', workbook: true })
    expect(file.sheets[0]).toMatchObject({
      name: 'Kinder', headings: ['Vorname', 'Nachname', 'Geb.-Datum'], rows: [['Mia', 'Sonne', '2021-05-03']], lines: [3],
      mapping: ['firstName', 'lastName', 'birthDate'],
    })
    // The second sheet holds a heading only: listed, empty.
    expect(file.sheets[1]).toMatchObject({ name: 'Zweites', rows: [], unusable: null })
  })

  it('refuses old Excel files, other files, too large files and files without children', async () => {
    const ole = Buffer.concat([Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), Buffer.alloc(100)])
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { data: ole, filename: 'kinder.xls' }))).toEqual({ status: 400, code: 'child_import_file_xls' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { data: Buffer.from('%PDF-1.7'), filename: 'kinder.pdf' }))).toEqual({ status: 400, code: 'child_import_file_type' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { data: Buffer.from('a\u0000b'), filename: 'kinder.csv' }))).toEqual({ status: 400, code: 'child_import_file_type' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { data: Buffer.alloc(5 * 1024 * 1024 + 1, 0x41), filename: 'kinder.csv' })))
      .toEqual({ status: 413, code: 'child_import_file_too_large' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, csv('Vorname;Nachname\n')))).toEqual({ status: 422, code: 'child_import_no_rows' })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, csv('')))).toEqual({ status: 422, code: 'child_import_no_rows' })
  })

  it('refuses more than 2000 children, more than 100 columns and an overlong cell', async () => {
    const many = `Vorname;Nachname\n${'Mia;Sonne\n'.repeat(2001)}`
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, csv(many)))).toEqual({ status: 413, code: 'child_import_too_many_rows', details: { max: 2000 } })
    const wide = `${Array.from({ length: 101 }, (_, index) => `S${index}`).join(';')}\nx\n`
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, csv(wide)))).toEqual({ status: 413, code: 'child_import_too_many_columns', details: { max: 100 } })
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, csv(`Vorname;Notiz\nMia;${'x'.repeat(2001)}\n`))))
      .toEqual({ status: 413, code: 'child_import_cell_too_long', details: { line: 2, max: 2000 } })
    const xlsxRows = [['Vorname', 'Nachname'], ...Array.from({ length: 2010 }, () => ['Mia', 'Sonne'])]
    expect(await failed(() => readChildImportFile(db, OFFICE, 1, { data: testXlsx(xlsxRows), filename: 'k.xlsx' })))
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
        'Geschlecht „divers“: bitte Mädchen oder Junge (auch w oder m) oder leer lassen', 'Gruppe „Füchse“ gibt es in dieser Einrichtung nicht',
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

  it('takes the Krankenkasse into the Gesundheit and names an invalid e-mail address of a Bezugsperson', () => {
    const data: ChildImportInput = {
      headings: ['Vorname', 'Nachname', 'Geburtsdatum', 'KK', 'Mutter', 'E-Mail Mutter'],
      rows: [
        ['Mia', 'Sonne', '03.05.2021', 'AOK', 'Anna Sonne', '-'], ['Ben', 'Mond', '04.05.2021', '', 'Eva Mond', 'eva.mond'],
        ['Kai', 'Stern', '05.05.2021', 'x'.repeat(201), 'Ida Stern', `${'x'.repeat(200)}@example.org`],
      ],
      mapping: ['firstName', 'lastName', 'birthDate', 'healthInsurance', 'contact1.name', 'contact1.email'],
    }
    const result = preview(data)
    expect(result.rows.map(row => row.problems)).toEqual([
      [], ['Bezugsperson 1: E-Mail „eva.mond“ ist keine gültige E-Mail-Adresse'],
      ['Bezugsperson 1: E-Mail: zu lang (höchstens 200 Zeichen)', 'Krankenkasse: zu lang (höchstens 200 Zeichen)'],
    ])
    expect(result.rows[0]!.filled).toEqual(['Krankenkasse: AOK'])
    commit(data, [0])
    const mia = getChild(db, admin, db.select().from(children).all()[0]!.id, TODAY)
    expect(mia.health.healthInsurance).toBe('AOK')
    expect(mia.contacts).toEqual([expect.objectContaining({ name: 'Anna Sonne', email: '', note: '' })])
  })

  describe('Geburtsort, Staatsangehörigkeit, Familiensprache and „Eltern sind“', () => {
    const originInput = (rows: string[][]): ChildImportInput => ({
      headings: ['Vorname', 'Nachname', 'Geburtsdatum', 'Geburtsort', 'Nationalität', '2. Staatsangehörigkeit', 'Muttersprache', 'Familienstand'],
      rows: rows.map(row => [...row, ...Array(8 - row.length).fill('')]),
      mapping: ['firstName', 'lastName', 'birthDate', 'birthPlace', 'nationality', 'secondNationality', 'familyLanguage', 'parentsStatus'],
    })

    it('fills them, two Staatsangehörigkeiten from one column or two', () => {
      const data = originInput([
        ['Mia', 'Sonne', '03.05.2021', 'Mannheim', 'deutsch / türkisch', '', 'Türkisch', 'getrennt'],
        ['Ben', 'Mond', '04.05.2021', '', 'deutsch', 'Polnisch', '', 'ledig, zusammenlebend'],
        ['Kai', 'Stern', '05.05.2021'],
      ])
      const result = preview(data)
      expect(result.rows.map(row => [row.status, row.filled])).toEqual([
        // The values as they will be stored, so that somebody can notice a wrong one.
        ['ok', ['Geburtsort: Mannheim', 'Staatsangehörigkeit: deutsch, türkisch', 'Familiensprache: Türkisch', 'Eltern sind: getrennt lebend']],
        ['ok', ['Staatsangehörigkeit: deutsch, Polnisch', 'Eltern sind: zusammenlebend']], ['ok', []],
      ])
      expect(commit(data, [0, 1, 2]).created).toBe(3)
      const stored = db.select().from(children).all().map(row => [row.birthPlace, row.nationality, row.secondNationality, row.familyLanguage, row.parentsStatus])
      expect(stored).toEqual([
        ['Mannheim', 'deutsch', 'türkisch', 'Türkisch', 'separated'], ['', 'deutsch', 'Polnisch', '', 'cohabiting'], ['', '', '', '', null],
      ])
    })

    it('names too long values and a third Staatsangehörigkeit; a Familienstand it cannot map goes into the family\'s comment', () => {
      const long = 'x'.repeat(101)
      const result = preview(originInput([
        ['Mia', 'Sonne', '03.05.2021', long, long, '', long],
        ['Ben', 'Mond', '04.05.2021', '', 'deutsch, türkisch', 'polnisch'],
        ['Kai', 'Stern', '05.05.2021', '', '', '', '', 'ledig'],
        ['Ida', 'Wolke', '05.05.2021', '', '', '', '', 'kompliziert'],
      ]))
      expect(result.rows.map(row => row.problems)).toEqual([
        ['Geburtsort: zu lang (höchstens 100 Zeichen)', 'Staatsangehörigkeit: zu lang (höchstens 100 Zeichen)', 'Familiensprache: zu lang (höchstens 100 Zeichen)'],
        ['Staatsangehörigkeit „deutsch, türkisch, polnisch“: höchstens zwei'], [], [],
      ])
      expect(result.rows.slice(2).map(row => [row.status, row.filled, row.notes.filter(note => note.includes('Familienstand'))])).toEqual([
        ['ok', ['Kommentar zur Familie: Familienstand laut Liste: ledig'], ['Familienstand „ledig“ passt zu keiner Auswahl – steht im Kommentar zur Familie']],
        ['ok', ['Kommentar zur Familie: Familienstand laut Liste: kompliziert'], ['Familienstand „kompliziert“ passt zu keiner Auswahl – steht im Kommentar zur Familie']],
      ])
    })

    it('reads „-“, „k. A.“ and „keine“ as nothing: neither stored nor shown', () => {
      const data = originInput([['Mia', 'Sonne', '03.05.2021', '-', 'deutsch', 'keine', 'k. A.', '–'], ['Ben', 'Mond', '04.05.2021', '', 'nein', '-']])
      expect(preview(data).rows.map(row => [row.status, row.filled])).toEqual([['ok', ['Staatsangehörigkeit: deutsch']], ['ok', []]])
      commit(data, [0, 1])
      expect(db.select().from(children).all().map(row => [row.birthPlace, row.nationality, row.secondNationality, row.familyLanguage, row.parentsStatus]))
        .toEqual([['', 'deutsch', '', '', null], ['', '', '', '', null]])
    })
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
    expect(commit(data, [0, 1])).toMatchObject({ created: 2, planned: 0 })
    const rows = db.select().from(children).all()
    expect(rows.map(row => `${row.firstName} ${row.lastName}`)).toEqual(['Mia Sonne', 'Ben Mond'])
    const mia = getChild(db, admin, rows[0]!.id, TODAY)
    expect(mia.master).toMatchObject({
      firstName: 'Mia', lastName: 'Sonne', birthDate: '2021-05-03', gender: 'girl', address: 'Hauptstr. 1, 69123 Heidelberg',
      groupId: bears, careTypeId: fullDay, entryDate: '2024-09-01', admissionStatus: 'contract', note: '',
    })
    expect(mia.contacts).toEqual([
      expect.objectContaining({
        name: 'Anna Sonne', relation: 'Mutter', phoneHome: '06221 1', mayPickUp: true, isGuardian: false, email: 'anna@example.org', note: '',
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

  it('splits a single name column and remembers the assignment for the next file of the facility', async () => {
    const data: ChildImportInput = {
      headings: ['Name Kind', 'Geb.', 'Lieblingsessen', 'Gruppe'], rows: [['Sonne, Mia', '03.05.2021', 'Nudeln', 'Bären']],
      mapping: ['fullName', 'birthDate', null, 'group'],
    }
    // Without an entry date: a planned contract child (under „Planung“).
    expect(commit(data, [0])).toMatchObject({ created: 1, planned: 1 })
    expect(db.select().from(children).get()).toMatchObject({ firstName: 'Mia', lastName: 'Sonne', groupId: bears, entryDate: null })
    expect(rememberedMapping(db, 1)).toEqual({ namekind: 'fullName', geb: 'birthDate', gruppe: 'group' })
    const next = await readChildImportFile(db, OFFICE, 1, csv('Gruppe;Name Kind;Lieblingsessen;Geb.\nBären;Mond, Ben;Reis;2022-01-10\n'))
    expect(next.sheets[0]).toMatchObject({ mapping: ['group', 'fullName', null, 'birthDate'], remembered: true })
    // „Lieblingsessen“ had no suggestion: leaving it out was no decision. Leaving out the suggested „Gruppe“ is one.
    commit({ headings: ['Name Kind', 'Geb.', 'Gruppe'], rows: [['Mond, Ben', '10.01.2022', 'Bären']], mapping: ['fullName', 'birthDate', null] }, [0])
    expect(rememberedMapping(db, 1)).toEqual({ namekind: 'fullName', geb: 'birthDate', gruppe: '' })
    expect((await readChildImportFile(db, OFFICE, 1, csv('Gruppe;Name Kind\nBären;Mond, Ben\n'))).sheets[0]!.mapping).toEqual([null, 'fullName'])
    // Another facility has its own memory.
    expect(rememberedMapping(db, addFacility(db, 'Krippe'))).toEqual({})
  })

  it('lets an old „nicht übernehmen“ not hold back a field there was not yet, and keeps the one of a field there was', async () => {
    writeSetting(db, 'child_import_mapping:1', JSON.stringify([['geburtsort', ''], ['iban', ''], ['knachname', ''], ['1epberuf', ''], ['gruppe', ''], ['notiz', '']]))
    const read = await readChildImportFile(db, OFFICE, 1, csv('KVorname;KNachname;Geburtsort;IBAN;1EP Beruf;Gruppe;Notiz\nMia;Sonne;Mannheim;;;Bären;\n'))
    expect(read.sheets[0]!.mapping).toEqual(['firstName', 'lastName', 'birthPlace', 'iban', 'contact1.occupation', null, null])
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
    unknown[4] = 'purgeOn'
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
    expect(commit(input([BEN]), [0])).toMatchObject({ created: 1, planned: 0 })
    expect(db.select().from(children).where(eq(children.facilityId, other)).all()).toHaveLength(1)
    expect(db.select().from(children).where(eq(children.facilityId, 1)).all()).toHaveLength(1)
  })
})

describe('files without headings, notes, names written differently and many rows', () => {
  let db: Db
  let admin: ChildActor
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
  })
  const commit = (data: ChildImportInput, include: number[]) => commitChildImport(db, admin, 1, { ...data, include }, NOW)

  it('says when the first row looks like a child, takes it as one on request and remembers nothing of it', async () => {
    const file = (await readChildImportFile(db, OFFICE, 1, csv('Mia;Sonne;03.05.2021;0170 1234567\nBen;Mond;10.01.2022;0170 7654321\n'), NOW)).sheets[0]!
    expect(file).toMatchObject({ headings: ['Mia', 'Sonne', '03.05.2021', '0170 1234567'], headingLine: 1, lines: [2], headingsLookLikeData: true })
    const table = withFirstRowAsChild(file)
    expect(table).toEqual({
      headings: ['Spalte A', 'Spalte B', 'Spalte C', 'Spalte D'], lines: [1, 2],
      rows: [['Mia', 'Sonne', '03.05.2021', '0170 1234567'], ['Ben', 'Mond', '10.01.2022', '0170 7654321']],
    })
    const mapping = ['firstName', 'lastName', 'birthDate', null]
    // Assigned as it was read: the first child is no row, and no heading (a value) is remembered.
    expect(commit({ headings: file.headings, rows: file.rows, lines: file.lines, mapping }, [0])).toMatchObject({ created: 1, planned: 1 })
    expect(readSetting(db, 'child_import_mapping:1') ?? null).toBeNull()
    // With „Die erste Zeile ist schon ein Kind“: both children; neither a value nor the made-up „Spalte A“ is remembered.
    expect(commit({ ...table, mapping }, [0])).toMatchObject({ created: 1, planned: 1 })
    expect(db.select().from(children).all().map(row => row.firstName)).toEqual(['Ben', 'Mia'])
    expect(rememberedMapping(db, 1)).toEqual({})
    // A file with headings is not taken for one without.
    expect((await readChildImportFile(db, OFFICE, 1, csv('Vorname;Nachname;Geburtsdatum\nMia;Sonne;03.05.2021\n'), NOW)).sheets[0]!.headingsLookLikeData).toBe(false)
    for (const value of ['03.05.2021', 'anna@example.org', '0170 1234567', '+49 6221 1234', '69123', 'DE89 3704 0044 0532 0130 00', 'de89370400440532013000']) expect(headingLooksLikeValue(value, TODAY), value).toBe(true)
    for (const heading of ['Vorname', 'PLZ', 'Tel. Mutter', 'Geb.-Datum', 'E-Mail', 'Gruppe 2']) expect(headingLooksLikeValue(heading, TODAY), heading).toBe(false)
  })

  it('keeps the remembered headings in order, the newest last, and leaves overlong ones out', () => {
    const long = `Bemerkungen ${'x'.repeat(60)}`
    commit({ headings: ['Vorname', 'Nachname', 'Geburtsdatum', '123'], rows: [['Mia', 'Sonne', '2021-05-03', '']], mapping: ['firstName', 'lastName', 'birthDate', null] }, [0])
    commit({ headings: ['Vorname', 'Name', 'Geb.', long], rows: [['Ben', 'Mond', '2022-01-10', '']], mapping: ['firstName', 'lastName', 'birthDate', 'note'] }, [0])
    expect(JSON.parse(readSetting(db, 'child_import_mapping:1')!)).toEqual([
      ['nachname', 'lastName'], ['geburtsdatum', 'birthDate'], ['vorname', 'firstName'], ['name', 'lastName'], ['geb', 'birthDate'],
    ])
  })

  it('notes that a child without an entry date is under „Planung“, and counts them', () => {
    const data: ChildImportInput = {
      headings: ['Vorname', 'Nachname', 'Geburtsdatum', 'Eintritt'],
      rows: [['Mia', 'Sonne', '2021-05-03', '01.09.2024'], ['Ben', 'Mond', '2022-01-10', '']], mapping: ['firstName', 'lastName', 'birthDate', 'entryDate'],
    }
    expect(previewChildImport(db, admin, 1, data, NOW).rows.map(row => [row.status, row.notes])).toEqual([
      ['ok', []], ['ok', ['Ohne Eintritt: steht danach unter „Planung“, noch nicht in der Kinderliste']],
    ])
    expect(commit(data, [0, 1])).toMatchObject({ created: 2, planned: 1 })
  })

  it('finds a name written in decomposed Unicode (Mac) as the same child, and stores it composed', () => {
    addChild(db, 1, { firstName: 'Jörg', lastName: 'Müller', birthDate: '2021-05-03' })
    const decomposed = (text: string) => text.normalize('NFD')
    expect(decomposed('Müller')).not.toBe('Müller')
    const data: ChildImportInput = {
      headings: ['Vorname', 'Nachname', 'Geburtsdatum'],
      rows: [[decomposed('Jörg'), decomposed('Müller'), '2021-05-03'], [decomposed('Lüdia'), decomposed('Großmüller'), '2022-01-10']],
      mapping: ['firstName', 'lastName', 'birthDate'],
    }
    expect(previewChildImport(db, admin, 1, data, NOW).rows.map(row => row.status)).toEqual(['duplicate', 'ok'])
    commit(data, [1])
    expect(db.select().from(children).all().map(row => row.lastName)).toEqual(['Müller', 'Großmüller'])
  })

  it('checks 2000 rows against the automatic leaving at once, not once per child', () => {
    db.update(facilities).set({ autoLeaveSchoolChildren: true }).where(eq(facilities.id, 1)).run()
    const rows = Array.from({ length: 2000 }, (_, index) => [`Kind${index}`, `Nachname${index}`, '2022-01-10', '01.09.2025'])
    // Row 1500: its school start has passed – the run would take it at once.
    rows[1500] = ['Schul', 'Kind', '01.03.2020', '01.09.2023']
    const data: ChildImportInput = {
      headings: ['Vorname', 'Nachname', 'Geburtsdatum', 'Eintritt'], rows, mapping: ['firstName', 'lastName', 'birthDate', 'entryDate'],
    }
    let start = performance.now()
    const preview = previewChildImport(db, admin, 1, data, NOW)
    // Before, each child read all children of the facility again: about 20 s for 2000 rows.
    expect(performance.now() - start).toBeLessThan(10_000)
    expect(preview.rows.filter(row => row.status !== 'ok').map(row => [row.index, row.problems])).toEqual([
      [1500, ['Würde sofort automatisch abgemeldet, weil der Schulstart schon erreicht ist']],
    ])
    expect(db.select().from(children).all()).toHaveLength(0)
    start = performance.now()
    expect(failure(() => commit(data, rows.map((_, index) => index)))).toEqual({
      status: 409, code: 'child_import_row_failed', details: { line: 1502, reason: 'Würde sofort automatisch abgemeldet, weil der Schulstart schon erreicht ist' },
    })
    expect(db.select().from(children).all()).toHaveLength(0)
    expect(commit(data, rows.map((_, index) => index).filter(index => index !== 1500))).toMatchObject({ created: 1999, planned: 0 })
    expect(performance.now() - start).toBeLessThan(20_000)
  }, 120_000)
})
