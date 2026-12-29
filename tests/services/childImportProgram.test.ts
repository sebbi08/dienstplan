import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { childBankDetails, children } from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { ServiceError } from '../../server/lib/errors'
import { createCareType } from '../../server/services/careTypes'
import { childIban, getBankDetails } from '../../server/services/childBank'
import { readSetting } from '../../server/services/appSettings'
import { commitChildImport, previewChildImport, readChildImportFile, rememberedMapping } from '../../server/services/childImport'
import { getChild } from '../../server/services/children'
import { CHILD_IMPORT_LIMITS, foldHeading, type ChildImportInput } from '../../shared/domain/childImport'
import { childImportPreviewSchema } from '../../server/schemas'
import { addEmployee, addGroup, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'
import { testXlsx } from '../helpers/xlsx'

/**
 * „Kinder übernehmen“ with the export of another programme: one row per child, 77 columns for the child (K…), two
 * Erziehungspersonen (1EP …, 2EP …), the bank and the family. Suggestion, preview, import and the records, with
 * invented children; what only Leitung and Träger may see never reaches anyone else.
 */
const NOW = new Date('2026-12-28T09:00:00.000Z')
const TODAY = '2026-12-28'

const person = (slot: number) => [
  'Status', 'Anrede', 'Titel', 'Nachname', 'Vorname', 'Strasse/Hnr.', 'Strasse', 'Hausnr.', 'Plz', 'Ort', 'Geburtsdatum', 'Konfession', 'Nationalitaet',
  'Telefon privat', 'Telefon Mobil', 'Telefon dienstlich', 'Email', 'Beruf',
].map(heading => `${slot}EP ${heading}`)
const HEADINGS = [
  'Lfd. Nummer', 'ID Extern', 'KNachname', 'KVorname', 'KGeburtstag', 'KGeschlecht', 'KStrasse/Hnr.', 'KStrasse', 'KHausnr.', 'KPlz', 'KOrt', 'KStadtteil',
  'KWohnhaft', 'KGeburtsort', 'KKonfession', 'KFamiliensprache', 'KFamiliensprache2', 'KNationalitaet', 'KNationalitaet2', 'KHerkunftsland',
  'KGesundheit', 'KKrankenkasse', 'Anmeldung', 'Aufnahme', 'Entlassdatum', 'Betreuungszeit', 'Kommentar zum Betreuungswunsch',
  ...person(1), ...person(2),
  'Zahlweg', 'Bank Kontoinhaber', 'IBAN', 'BIC', 'Name Bank', 'Debitorennummer', 'Mandatsreferenznummer', 'Mandat gültig ab',
  'Geschwister Anzahl', 'Geschwister KiTa', 'Familienstand', 'Fam Alleinerziehend?', 'Fam Herkunftsland Ausland?', 'Fam Kommentar',
]
const personFields = (slot: number) => [
  'relation', 'salutation', 'title', 'lastName', 'firstName', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'birthDate', 'denomination',
  'nationality', 'phoneHome', 'phoneMobile', 'phoneWork', 'email', 'occupation',
].map(part => `contact${slot}.${part}`)
const FIELDS = [
  'childNumber', null, 'lastName', 'firstName', 'birthDate', 'gender', 'street', 'streetName', 'houseNumber', 'zip', 'city', 'cityDistrict',
  'livesWith', 'birthPlace', 'denomination', 'familyLanguage', 'secondFamilyLanguage', 'nationality', 'secondNationality', 'originCountry',
  'healthNotes', 'healthInsurance', 'registeredOn', 'entryDate', 'leftOn', 'careTime', 'careRequest',
  ...personFields(1), ...personFields(2),
  'paymentMethod', 'accountHolder', 'iban', 'bic', 'bankName', 'debtorNumber', 'mandateReference', 'mandateValidFrom',
  'siblingsTotal', 'siblingsHere', 'parentsStatus', 'singleParent', 'parentFromAbroad', 'familyNote',
]

/** A row by its headings; everything else is empty. */
function row(values: Record<string, string>): string[] {
  for (const heading of Object.keys(values)) if (!HEADINGS.includes(heading)) throw new Error(heading)
  return HEADINGS.map(heading => values[heading] ?? '')
}
const IBAN = 'DE89370400440532013000'
const MIA = row({
  'Lfd. Nummer': '1', 'ID Extern': 'X-77', 'KNachname': 'Sonne', 'KVorname': 'Mia', 'KGeburtstag': '03.05.2021', 'KGeschlecht': 'w',
  'KStrasse/Hnr.': 'Hauptstr. 12', 'KStrasse': 'Hauptstr.', 'KHausnr.': '12', 'KPlz': '69123', 'KOrt': 'Heidelberg', 'KStadtteil': 'Pfaffengrund',
  'KWohnhaft': 'bei beiden Eltern', 'KGeburtsort': 'Mannheim', 'KKonfession': 'katholisch', 'KFamiliensprache': 'Deutsch', 'KFamiliensprache2': 'Polnisch',
  'KNationalitaet': 'deutsch', 'KNationalitaet2': 'polnisch', 'KHerkunftsland': 'Polen', 'KGesundheit': 'trägt eine Brille', 'KKrankenkasse': 'AOK',
  'Anmeldung': '10.01.2023', 'Aufnahme': '01.09.2024', 'Betreuungszeit': 'Ganztags', 'Kommentar zum Betreuungswunsch': 'gern ab 7 Uhr',
  '1EP Status': 'Mutter', '1EP Anrede': 'Frau', '1EP Titel': 'Dr.', '1EP Nachname': 'Sonne', '1EP Vorname': 'Anna', '1EP Strasse/Hnr.': 'Hauptstr. 12',
  '1EP Strasse': 'Hauptstr.', '1EP Hausnr.': '12', '1EP Plz': '69123', '1EP Ort': 'Heidelberg', '1EP Geburtsdatum': '04.04.1990', '1EP Konfession': 'katholisch',
  '1EP Nationalitaet': 'polnisch', '1EP Telefon privat': '06221 1', '1EP Telefon Mobil': '0170 1', '1EP Telefon dienstlich': '06221 9',
  '1EP Email': 'anna@example.org', '1EP Beruf': 'Ärztin',
  '2EP Status': 'Vater', '2EP Anrede': 'Herr', '2EP Nachname': 'Sonne', '2EP Vorname': 'Bernd', '2EP Telefon Mobil': '0170 2',
  'Zahlweg': 'Lastschrift', 'Bank Kontoinhaber': 'Anna Sonne', 'IBAN': 'DE89 3704 0044 0532 0130 00', 'BIC': 'cobadeffxxx', 'Name Bank': 'Commerzbank',
  'Debitorennummer': '10077', 'Mandatsreferenznummer': 'M-1', 'Mandat gültig ab': '01.09.2024',
  'Geschwister Anzahl': '2,00', 'Geschwister KiTa': '1', 'Familienstand': 'verh.', 'Fam Alleinerziehend?': 'nein', 'Fam Herkunftsland Ausland?': 'ja',
  'Fam Kommentar': 'Oma hilft mit',
})
/** One parent, the street in two columns, an unknown Betreuungszeit, „ledig“, and the other programme's defaults for a second person. */
const BEN = row({
  'Lfd. Nummer': '2', 'KNachname': 'Mond', 'KVorname': 'Ben', 'KGeburtstag': '10.01.2022', 'KGeschlecht': 'm', 'KStrasse': 'Ringweg', 'KHausnr.': '3 a',
  'KPlz': '69124', 'KOrt': 'Heidelberg', 'Aufnahme': '01.09.2025', 'Entlassdatum': '31.07.2027', 'Betreuungszeit': '35 Stunden',
  '1EP Anrede': 'Frau', '1EP Nachname': 'Mond', '1EP Vorname': 'Carla', '1EP Strasse': 'Ringweg', '1EP Hausnr.': '3 a', '1EP Plz': '69124', '1EP Ort': 'Heidelberg',
  '2EP Anrede': 'Herr', '2EP Status': 'Vater', '2EP Plz': '69124', '2EP Ort': 'Heidelberg',
  'Geschwister Anzahl': '0', 'Familienstand': 'ledig', 'Fam Alleinerziehend?': 'ja',
})
/** Already gone – the mistake in the row does not matter then. */
const LEA = row({ 'KNachname': 'Stern', 'KVorname': 'Lea', 'KGeburtstag': '02.02.2020', 'KGeschlecht': 'unklar', 'Aufnahme': '01.09.2022', 'Entlassdatum': '31.07.2026' })
/** No Familienstand but „alleinerziehend: ja“. */
const KAI = row({
  'KNachname': 'Wolke', 'KVorname': 'Kai', 'KGeburtstag': '05.05.2022', 'Aufnahme': '01.09.2025', 'Fam Alleinerziehend?': 'ja',
  '1EP Nachname': 'Wolke', '1EP Vorname': 'Dana', 'Fam Herkunftsland Ausland?': 'nein',
})
/** Mistakes: a wrong IBAN, a phone number without a name. */
const IDA = row({
  'KNachname': 'Regen', 'KVorname': 'Ida', 'KGeburtstag': '06.06.2022', 'Aufnahme': '01.09.2025', 'IBAN': 'DE89370400440532013001', '2EP Telefon Mobil': '0170 5',
  'Geschwister Anzahl': 'viele',
})

function failure(run: () => unknown): { status: number; code: string } | null {
  try {
    run()
    return null
  }
  catch (error) {
    if (!(error instanceof ServiceError)) throw error
    return { status: error.statusCode, code: error.code }
  }
}

describe('a list of another programme', () => {
  let db: Db
  let leitung: ChildActor
  beforeEach(() => {
    db = createTestDb()
    leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 })
  })

  async function read(rows: string[][], viewer: ChildActor = leitung): Promise<ChildImportInput> {
    const file = await readChildImportFile(db, viewer, 1, { data: testXlsx([HEADINGS, ...rows]), filename: 'Mappe.xlsx' }, NOW)
    const { name, headings, rows: cells, lines, mapping } = file.sheets[0]!
    return { sheets: [{ name, headings, rows: cells, lines, mapping }], main: 0 }
  }

  it('suggests every one of the 77 columns without a hand laid on it', async () => {
    expect(HEADINGS).toHaveLength(77)
    const input = await read([MIA])
    expect(input.sheets[0]!.headings).toEqual(HEADINGS)
    expect(Object.fromEntries(HEADINGS.map((heading, at) => [heading, input.sheets[0]!.mapping[at]]))).toEqual(Object.fromEntries(HEADINGS.map((heading, at) => [heading, FIELDS[at]])))
  })

  it('previews what will be stored: values, hints, who is not taken – an IBAN only masked', async () => {
    const preview = previewChildImport(db, leitung, 1, await read([MIA, BEN, LEA, KAI, IDA]), NOW)
    expect(preview.rows.map(entry => [entry.name, entry.status, entry.problems, entry.notes])).toEqual([
      ['Mia Sonne', 'ok', [], []],
      ['Ben Mond', 'ok', [], [
        'Abmeldung zum 31.07.2027 wird eingetragen', 'Familienstand „ledig“ passt zu keiner Auswahl – steht im Kommentar zur Familie',
        'Betreuungszeit „35 Stunden“ ist keine Betreuungsform dieser Einrichtung – steht im „Kommentar zum Betreuungswunsch“',
      ]],
      ['Lea Stern', 'left', ['schon entlassen am 31.07.2026 – wird nicht angelegt'], []],
      ['Kai Wolke', 'ok', [], []],
      ['Ida Regen', 'error', [
        expect.stringMatching(/^IBAN „DE•.* 3001“ ist nicht gültig – bitte prüfen$/),
        'Bezugsperson 2: Name fehlt',
      ], []],
    ])
    const [mia, ben, , kai] = preview.rows
    expect(mia!.filled).toEqual(expect.arrayContaining([
      'Adresse: Hauptstr. 12, 69123 Heidelberg', 'Stadtteil: Pfaffengrund', 'Wohnhaft: bei beiden Eltern', 'Geburtsort: Mannheim', 'Staatsangehörigkeit: deutsch, polnisch',
      'Herkunftsland: Polen', 'Konfession: katholisch', 'Familiensprache: Deutsch, Polnisch', 'Angemeldet am: 10.01.2023', 'Betreuungsform: Ganztags',
      'Eltern sind: verheiratet', 'Geschwister: 2', 'Geschwister in der Kita: 1', 'Elternteil mit ausländischem Herkunftsland: ja',
      'Gesundheitshinweise: trägt eine Brille', 'Krankenkasse: AOK', 'Zahlweg: Lastschrift', 'Mandat gültig ab: 01.09.2024',
    ]))
    expect(mia!.people).toEqual([
      expect.objectContaining({ name: 'Anna Sonne', relation: 'Mutter', details: [
        'Anrede: Frau', 'Titel: Dr.', 'E-Mail: anna@example.org', 'Anschrift: Hauptstr. 12, 69123 Heidelberg', 'Geburtsdatum: 04.04.1990', 'Konfession: katholisch',
        'Staatsangehörigkeit: polnisch', 'Beruf: Ärztin',
      ] }),
      expect.objectContaining({ name: 'Bernd Sonne', relation: 'Vater', details: ['Anrede: Herr'] }),
    ])
    // The other programme's defaults (Anrede, Status, address) without a name are no second person; the Beziehung is not guessed.
    expect(ben!.people.map(entry => [entry.name, entry.relation])).toEqual([['Carla Mond', '']])
    expect(ben!.filled).toEqual(expect.arrayContaining(['Adresse: Ringweg 3 a, 69124 Heidelberg', 'Geschwister: 0']))
    expect(ben!.filled.some(text => text.startsWith('Eltern sind'))).toBe(false)
    expect(kai!.filled).toEqual(expect.arrayContaining(['Eltern sind: alleinerziehend', 'Elternteil mit ausländischem Herkunftsland: nein']))
    expect(JSON.stringify(preview)).not.toMatch(/0440532013|0440 ?0532/)
    expect(db.select().from(children).all()).toEqual([])
  })

  it('creates the children with everything, for Leitung to read', async () => {
    const input = await read([MIA, BEN, LEA, KAI])
    expect(failure(() => commitChildImport(db, leitung, 1, { ...input, include: [0, 2] }, NOW))).toEqual({ status: 409, code: 'child_import_row_failed' })
    let withBank = -1
    expect(commitChildImport(db, leitung, 1, { ...input, include: [0, 1, 3] }, NOW, (_tx, _created, bank) => {
      withBank = bank
    // Neither a group nor who has custody or may pick up is in the list: left to do by hand.
    })).toEqual({ created: 3, planned: 0, withoutGroup: 3, withoutGuardian: 3, withoutPickUp: 3 })
    expect(withBank).toBe(1)
    const [mia, ben, kai] = db.select().from(children).all().map(({ id }) => getChild(db, leitung, id, TODAY))
    expect(mia!.master).toMatchObject({
      lastName: 'Sonne', firstName: 'Mia', birthDate: '2021-05-03', gender: 'girl', address: 'Hauptstr. 12, 69123 Heidelberg', cityDistrict: 'Pfaffengrund',
      livesWith: 'bei beiden Eltern', birthPlace: 'Mannheim', denomination: 'katholisch', familyLanguage: 'Deutsch', secondFamilyLanguage: 'Polnisch',
      nationality: 'deutsch', secondNationality: 'polnisch', originCountry: 'Polen', registeredOn: '2023-01-10', entryDate: '2024-09-01', careRequest: 'gern ab 7 Uhr',
    })
    expect(mia!.master.careTypeId).not.toBeNull()
    expect(mia!.health).toMatchObject({ healthNotes: 'trägt eine Brille', healthInsurance: 'AOK' })
    expect(mia!.family).toMatchObject({ parentsStatus: 'married', siblingsTotal: 2, siblingsHere: 1, parentFromAbroad: true, familyNote: 'Oma hilft mit' })
    expect(mia!.contacts).toEqual([
      expect.objectContaining({
        name: 'Anna Sonne', relation: 'Mutter', salutation: 'Frau', title: 'Dr.', address: 'Hauptstr. 12, 69123 Heidelberg', birthDate: '1990-04-04',
        denomination: 'katholisch', nationality: 'polnisch', phoneHome: '06221 1', phoneMobile: '0170 1', phoneWork: '06221 9', email: 'anna@example.org', occupation: 'Ärztin',
        // Never derived.
        isGuardian: false, mayPickUp: false,
      }),
      expect.objectContaining({ name: 'Bernd Sonne', relation: 'Vater', salutation: 'Herr', isGuardian: false, mayPickUp: false }),
    ])
    const miaId = db.select().from(children).all()[0]!.id
    expect(getBankDetails(db, leitung, miaId, TODAY)).toMatchObject({
      paymentMethod: 'Lastschrift', accountHolder: 'Anna Sonne', bic: 'COBADEFFXXX', bankName: 'Commerzbank', debtorNumber: '10077', mandateReference: 'M-1', mandateValidFrom: '2024-09-01',
    })
    expect(childIban(db, leitung, miaId, TODAY)).toBe(IBAN)

    expect(ben!).toMatchObject({ leftOn: '2027-07-31', master: { address: 'Ringweg 3 a, 69124 Heidelberg', careTypeId: null, careRequest: 'Betreuungszeit laut Liste: 35 Stunden' } })
    expect(ben!.family).toMatchObject({ parentsStatus: null, siblingsTotal: 0, siblingsHere: null, familyNote: 'Familienstand laut Liste: ledig (alleinerziehend: ja)' })
    expect(ben!.contacts.map(contact => [contact.name, contact.relation])).toEqual([['Carla Mond', '']])
    expect(kai!.family).toMatchObject({ parentsStatus: 'single_parent', parentFromAbroad: false })
    expect(db.select().from(childBankDetails).all()).toHaveLength(1)
  })

  it('never shows staff, a Gruppenleitung or the tablet the protected values of an imported child', async () => {
    const bears = addGroup(db, 1, 'Bären')
    commitChildImport(db, leitung, 1, { ...await read([MIA]), include: [0] }, NOW)
    db.update(children).set({ groupId: bears }).run()
    const id = db.select().from(children).all()[0]!.id
    const viewers: ChildActor[] = [
      asChildViewer(addUser(db, 'mia', 'observer', addEmployee(db, 'Mia Mitarbeiterin'))), asChildViewer(addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))),
      // The tablet unlocked by the Leitung: her rights, but never in the office.
      { ...leitung, onTablet: true },
    ]
    for (const viewer of viewers) {
      const record = getChild(db, viewer, id, TODAY)
      expect(record.master.lastName).toBe('Sonne')
      expect(record.family).toBeNull()
      expect(JSON.stringify(record), viewer.name).not.toMatch(
        /Mannheim|polnisch|katholisch|bei beiden Eltern|gern ab 7 Uhr|2023-01-10|Oma hilft|Ärztin|1990-04-04|"Dr\."|Commerzbank|Lastschrift|0532|married/)
      expect(failure(() => getBankDetails(db, viewer, id, TODAY)), viewer.name).toEqual({ status: 403, code: 'forbidden' })
      expect(failure(() => childIban(db, viewer, id, TODAY)), viewer.name).toEqual({ status: 403, code: 'forbidden' })
    }
  })

  it('offers and takes the Bankdaten only with their right: neither suggested nor accepted from anyone else', async () => {
    const withoutBank: ChildActor = { ...leitung, permissions: new Set([...leitung.permissions].filter(key => key !== 'children.bank')) }
    const input = await read([MIA], withoutBank)
    const bank = new Set(['paymentMethod', 'accountHolder', 'iban', 'bic', 'bankName', 'debtorNumber', 'mandateReference', 'mandateValidFrom'])
    expect(input.sheets[0]!.mapping).toEqual(FIELDS.map(field => (field !== null && bank.has(field) ? null : field)))
    const sent = { ...input, sheets: [{ ...input.sheets[0]!, mapping: FIELDS }] }
    expect(failure(() => previewChildImport(db, withoutBank, 1, sent, NOW))).toEqual({ status: 403, code: 'forbidden' })
    expect(failure(() => commitChildImport(db, withoutBank, 1, { ...sent, include: [0] }, NOW))).toEqual({ status: 403, code: 'forbidden' })
    expect(db.select().from(children).all()).toEqual([])
    commitChildImport(db, withoutBank, 1, { ...input, include: [0] }, NOW)
    expect(db.select().from(childBankDetails).all()).toEqual([])
    // Not offered is not decided: whoever has the right is still suggested the bank columns.
    expect((await read([BEN])).sheets[0]!.mapping).toEqual(FIELDS)
  })

  it('leaves the prepared rows with only a running number out, keeps the line numbers and refuses a list of nothing else', async () => {
    const prepared = (number: number) => row({ 'Lfd. Nummer': String(number), 'ID Extern': '-' })
    const input = await read([MIA, prepared(2), prepared(3), KAI, ...Array.from({ length: 40 }, (_, index) => prepared(index + 5))])
    expect(input.sheets[0]!.rows).toHaveLength(44)
    const preview = previewChildImport(db, leitung, 1, input, NOW)
    expect(preview.rows.map(entry => [entry.index, entry.line, entry.name, entry.status])).toEqual([[0, 2, 'Mia Sonne', 'ok'], [3, 5, 'Kai Wolke', 'ok']])
    expect(preview).toMatchObject({ emptyRows: 42, skipped: [], skippedCount: 0 })
    // An empty row is no child to choose.
    expect(failure(() => commitChildImport(db, leitung, 1, { ...input, include: [0, 1] }, NOW))).toEqual({ status: 400, code: 'invalid_input' })
    expect(commitChildImport(db, leitung, 1, { ...input, include: [0, 3] }, NOW)).toMatchObject({ created: 2 })
    const empty = await read([prepared(1), prepared(2)])
    expect(failure(() => previewChildImport(db, leitung, 1, empty, NOW))).toEqual({ status: 422, code: 'child_import_only_numbers' })
    expect(failure(() => commitChildImport(db, leitung, 1, { ...empty, include: [0] }, NOW))).toEqual({ status: 422, code: 'child_import_only_numbers' })
  })

  it('takes a word for the number of siblings into the comment, „nein“ as 0, and keeps a number out of range red', async () => {
    const child = (name: string, total: string, here: string, more: Record<string, string> = {}) => row({
      'KNachname': 'Berg', 'KVorname': name, 'KGeburtstag': '06.06.2022', 'Aufnahme': '01.09.2025', 'Geschwister Anzahl': total, 'Geschwister KiTa': here, ...more,
    })
    const input = await read([child('Ada', '1', 'ja', { 'Fam Kommentar': 'Oma hilft' }), child('Bo', 'nein', 'nein'), child('Cem', '2', '3'), child('Dora', '31', '')])
    expect(previewChildImport(db, leitung, 1, input, NOW).rows.map(entry => [entry.status, entry.problems, entry.notes])).toEqual([
      ['ok', [], ['Geschwister in der Kita „ja“ ist keine Zahl – steht im Kommentar zur Familie']],
      ['ok', [], []],
      ['ok', [], ['Mehr Geschwister in der Kita (3) als insgesamt (2) – bitte prüfen']],
      ['error', ['Anzahl Geschwister „31“: bitte eine Zahl von 0 bis 30 oder leer lassen'], []],
    ])
    commitChildImport(db, leitung, 1, { ...input, include: [0, 1, 2] }, NOW)
    expect(db.select().from(children).all().map(({ id }) => getChild(db, leitung, id, TODAY).family)).toMatchObject([
      { siblingsTotal: 1, siblingsHere: null, familyNote: 'Oma hilft\nGeschwister in der Kita laut Liste: ja' }, { siblingsTotal: 0, siblingsHere: 0, familyNote: '' },
      { siblingsTotal: 2, siblingsHere: 3 },
    ])
  })

  it('puts street and house number together once, and takes „keine“ for no Gesundheitshinweis', async () => {
    const child = (name: string, both: string, street: string, number: string) => row({
      'KNachname': 'Berg', 'KVorname': name, 'KGeburtstag': '06.06.2022', 'Aufnahme': '01.09.2025', 'KStrasse/Hnr.': both, 'KStrasse': street, 'KHausnr.': number,
      'KPlz': '69123', 'KGesundheit': 'keine',
    })
    const input = await read([
      child('A', 'Straße des 17. Juni', '', '135'), child('B', 'Hauptstr. 12', '', '12 a'), child('C', 'Hauptstr. 12a', 'Hauptstr.', '12'), child('D', 'Hauptstr. 12', '', '14'),
      child('E', '', 'Q7', '7'), child('F', '', 'Weg 3', '12'), child('G', '', '', '12'), child('H', '', 'Hauptstr. 12', '12'), child('I', 'Q7', '', '24'),
      child('J', 'Hauptstr. 12 a-c', 'Hauptstr.', '12 a-c'), child('K', 'Hauptstr. 12a/b', '', '12 A/B'), child('L', 'Hauptstr. 12 Hinterhaus', '', '12 Hinterhaus'),
      child('M', 'Hauptstr. 12 Hinterhaus', '', '12'), child('N', 'Hauptstr. 12, 2. OG', '', '12'), child('O', 'Straße des 17. Juni', '', '17'),
      child('P', 'Hauptstr. 112', '', '12'), child('Q', '', 'C 4', '4'), child('R', 'C 4 4', 'C 4', '4'),
    ])
    const rows = previewChildImport(db, leitung, 1, input, NOW).rows
    expect(rows.map(entry => entry.filled)).toEqual([
      'Straße des 17. Juni 135', 'Hauptstr. 12 a', 'Hauptstr. 12a', 'Hauptstr. 12', 'Q7 7', 'Weg 3 12', '', 'Hauptstr. 12', 'Q7 24',
      'Hauptstr. 12 a-c', 'Hauptstr. 12a/b', 'Hauptstr. 12 Hinterhaus', 'Hauptstr. 12 Hinterhaus', 'Hauptstr. 12, 2. OG', 'Straße des 17. Juni 17',
      'Hauptstr. 112', 'C 4 4', 'C 4 4',
    ].map(street => [`Adresse: ${street ? `${street}, ` : ''}69123`]))
    commitChildImport(db, leitung, 1, { ...input, include: [0] }, NOW)
    expect(getChild(db, leitung, db.select().from(children).get()!.id, TODAY).health.healthNotes).toBe('')
  })

  it('remembers all headings of the list and no value of it', async () => {
    commitChildImport(db, leitung, 1, { ...await read([MIA]), include: [0] }, NOW)
    expect(rememberedMapping(db, 1)).toEqual(Object.fromEntries(HEADINGS.flatMap((heading, at) => (FIELDS[at] ? [[foldHeading(heading), FIELDS[at]]] : []))))
    expect(readSetting(db, 'child_import_mapping:1')).not.toMatch(/sonne|anna|mia|0532|commerz|lastschrift|heidelberg/i)
  })

  it('keeps nothing but headings and fields of the list, and reads several hundred children', async () => {
    const many = Array.from({ length: 400 }, (_, index) => MIA.map((cell, at) => (HEADINGS[at] === 'KVorname' ? `Mia ${index}` : cell)))
    const input = await read(many)
    expect(childImportPreviewSchema.safeParse(input).success).toBe(true)
    expect(JSON.stringify(input).length).toBeLessThan(CHILD_IMPORT_LIMITS.maxBodyBytes)
    expect(previewChildImport(db, leitung, 1, input, NOW).rows.filter(entry => entry.status === 'ok')).toHaveLength(400)
  }, 60_000)
})
