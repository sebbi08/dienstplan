import { describe, expect, it } from 'vitest'
import {
  INVALID, childImportFields, excelSerialToIso, foldHeading, missingImportFields, parseImportDate, parseImportField,
  parseImportGender, parseYesNo, relationOfHeading, splitFullName, suggestChildImportMapping, type ChildImportQuestion,
} from '../../shared/domain/childImport'

/** „Kinder übernehmen“: the fields, the suggestions by heading and the reading of the values (shared/domain/childImport.ts). */
const TODAY = '2026-12-28'
const QUESTIONS: ChildImportQuestion[] = [
  { id: 7, short: 'Fotos aufhängen', text: 'Einzel- und Gruppenfotos aufhängen' },
  { id: 8, short: 'Fotos Feste', text: 'Fotos hausinterner Feste' },
  { id: 9, short: 'Sonnenschutz', text: 'Sonnenschutz auftragen' },
]

describe('the fields of the import', () => {
  it('lists master data, three Bezugspersonen, health and one field per consent question', () => {
    const fields = childImportFields(QUESTIONS)
    expect(fields.slice(0, 3).map(field => field.key)).toEqual(['firstName', 'lastName', 'fullName'])
    expect(fields.filter(field => field.group === 'Bezugsperson 3').map(field => field.key)).toContain('contact3.email')
    expect(fields.find(field => field.key === 'contact2.phoneMobile')?.label).toBe('Bezugsperson 2: Handy')
    expect(fields.filter(field => field.group === 'Einwilligungen').map(field => [field.key, field.label]))
      .toEqual([['consent:7', 'Einwilligung: Fotos aufhängen'], ['consent:8', 'Einwilligung: Fotos Feste'], ['consent:9', 'Einwilligung: Sonnenschutz']])
  })

  it('parses field keys and refuses unknown ones', () => {
    expect(parseImportField('birthDate')).toEqual({ kind: 'master', key: 'birthDate' })
    expect(parseImportField('allergies')).toEqual({ kind: 'health', key: 'allergies' })
    expect(parseImportField('contact3.mayPickUp')).toEqual({ kind: 'contact', slot: 3, part: 'mayPickUp' })
    expect(parseImportField('consent:12')).toEqual({ kind: 'consent', questionId: 12 })
    for (const key of ['contact4.name', 'contact1.foo', 'consent:0', 'consent:x', '__proto__', 'leftOn', '']) expect(parseImportField(key), key).toBeNull()
  })

  it('names what an assignment still lacks', () => {
    expect(missingImportFields(['firstName', 'lastName', 'birthDate'])).toEqual([])
    expect(missingImportFields(['fullName', null, 'birthDate'])).toEqual([])
    expect(missingImportFields(['firstName', null])).toEqual(['Nachname', 'Geburtsdatum'])
    expect(missingImportFields([])).toEqual(['Vorname und Nachname (oder „Name“)', 'Geburtsdatum'])
  })
})

describe('the suggested assignment', () => {
  const suggest = (headings: string[], remembered = {}) => suggestChildImportMapping(headings, QUESTIONS, remembered)

  it('folds headings: case, umlauts, spaces and punctuation do not matter', () => {
    expect(foldHeading('Geb.-Datum')).toBe('gebdatum')
    expect(foldHeading(' Straße / Nr. ')).toBe('strassenr')
    expect(foldHeading('Tel. Mütter')).toBe('telmuetter')
  })

  it('suggests master, health and Bezugsperson fields by heading', () => {
    const { mapping, remembered } = suggest([
      'Vorname', 'Name', 'Geb.-Datum', 'Geschlecht', 'Straße', 'PLZ', 'Ort', 'Eintritt', 'Gruppe', 'Betreuungsform', 'Bemerkung',
      'Mutter', 'Tel. Mutter', 'Handy Vater', 'E-Mail Mutter', 'Vater', 'Abholberechtigt Vater', 'Bezugsperson 3', 'Bezugsperson 3 Telefon',
      'Sorgeberechtigt Mutter', 'Allergien', 'Kinderarzt', 'Telefon Kinderarzt', 'Masernschutz', 'Medikamente', 'Lieblingsessen',
    ])
    expect(remembered).toBe(false)
    expect(mapping).toEqual([
      'firstName', 'lastName', 'birthDate', 'gender', 'street', 'zip', 'city', 'entryDate', 'group', 'careType', 'note',
      'contact1.name', 'contact1.phoneHome', 'contact2.phoneMobile', 'contact1.email', 'contact2.name', 'contact2.mayPickUp',
      'contact3.name', 'contact3.phoneHome', 'contact1.isGuardian', 'allergies', 'pediatricianName', 'pediatricianPhone',
      'measlesProof', 'medications', null,
    ])
  })

  it('takes „Name“ alone (or „Name Kind“) as the whole name, and „Geburtstag“ as the birth date', () => {
    expect(suggest(['Name Kind', 'Geburtstag']).mapping).toEqual(['fullName', 'birthDate'])
    expect(suggest(['Name', 'geboren am']).mapping).toEqual(['fullName', 'birthDate'])
  })

  it('suggests a consent question by its short name or text, a part of it only when it names one question', () => {
    expect(suggest(['Fotos aufhängen', 'Einwilligung Fotos Feste', 'Sonnen', 'Fotos']).mapping)
      .toEqual(['consent:7', 'consent:8', 'consent:9', null])
  })

  it('suggests no field twice: the first column keeps it', () => {
    expect(suggest(['Vorname', 'Rufname', 'Geburtsdatum']).mapping).toEqual(['firstName', null, 'birthDate'])
  })

  it('prefers the remembered assignment, keeps „nicht übernehmen“ and drops fields that are gone', () => {
    const { mapping, remembered } = suggest(
      ['Kind', 'Geburtsdatum', 'Gruppe', 'Foto', 'Alt'],
      { kind: 'firstName', gruppe: '', foto: 'consent:9', alt: 'consent:99', geburtsdatum: 'entryDate' },
    )
    expect(remembered).toBe(true)
    expect(mapping).toEqual(['firstName', 'entryDate', null, 'consent:9', null])
    // Inherited keys of a plain object are no remembered headings.
    expect(suggest(['constructor', 'toString']).mapping).toEqual([null, null])
  })
})

describe('the values of a list', () => {
  it('reads German, ISO and Excel dates and refuses others', () => {
    expect(parseImportDate('03.05.2021', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('3.5.21', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('3.5.36', TODAY)).toBe('2036-05-03')
    expect(parseImportDate('3.5.37', TODAY)).toBe('1937-05-03')
    expect(parseImportDate('2021-05-03', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('2021-05-03T00:00:00', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('03/05/2021', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('03.05.2021 00:00:00', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('44319', TODAY)).toBe('2021-05-03')
    expect(parseImportDate('', TODAY)).toBeNull()
    for (const text of ['31.02.2021', 'morgen', '2021', '12', '1.1.1850', '2021-13-01', '0']) expect(parseImportDate(text, TODAY), text).toBe(INVALID)
  })

  it('converts Excel day numbers in both date systems (with the fictitious 29 February 1900)', () => {
    expect(excelSerialToIso(1)).toBe('1900-01-01')
    expect(excelSerialToIso(59)).toBe('1900-02-28')
    expect(excelSerialToIso(61)).toBe('1900-03-01')
    expect(excelSerialToIso(44319.75)).toBe('2021-05-03')
    expect(excelSerialToIso(42857, true)).toBe('2021-05-03')
    expect(excelSerialToIso(0)).toBeNull()
  })

  it('reads ja/nein, Mädchen/Junge and names', () => {
    for (const text of ['ja', 'Ja', 'x', 'X', '1', 'WAHR', '✓', 'liegt vor']) expect(parseYesNo(text), text).toBe(true)
    for (const text of ['nein', 'N', '0', 'falsch', 'fehlt']) expect(parseYesNo(text), text).toBe(false)
    for (const text of ['', ' ', '-']) expect(parseYesNo(text), text).toBeNull()
    expect(parseYesNo('vielleicht')).toBe(INVALID)
    for (const text of ['w', 'W', 'weiblich', 'Mädchen']) expect(parseImportGender(text), text).toBe('girl')
    for (const text of ['m', 'männlich', 'Junge']) expect(parseImportGender(text), text).toBe('boy')
    expect(parseImportGender('')).toBeNull()
    expect(parseImportGender('divers')).toBe(INVALID)
    expect(splitFullName('Sonne, Mia')).toEqual({ firstName: 'Mia', lastName: 'Sonne' })
    expect(splitFullName('Anna  Lena Meier')).toEqual({ firstName: 'Anna Lena', lastName: 'Meier' })
    expect(splitFullName('Meier')).toEqual({ firstName: '', lastName: 'Meier' })
    expect(relationOfHeading('Tel. Mutter')).toBe('Mutter')
    expect(relationOfHeading('Papa')).toBe('Vater')
    expect(relationOfHeading('Bezugsperson 3')).toBe('')
  })
})
