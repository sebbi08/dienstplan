import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  INVALID, childImportFields, isEmptyImportRow, isKnownHeading, saysNothingKnown, isBlankCell, parseImportCount, contactSheetKey, defaultMainSheet, excelSerialToIso, foldHeading, importSheetProblems, isContactSheetName, missingImportFields,
  isRememberedKey, parseConsentAnswer, parseConsentTick, parseImportDate, parseImportField, parseImportGender, parseParentsStatus, parseYesNo, relationOfHeading, sheetMatchMode, splitFullName,
  splitNationalities, suggestChildImportMapping, type ChildImportQuestion,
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
    for (const key of ['contact4.name', 'contact1.foo', 'consent:0', 'consent:x', '__proto__', 'purgeOn', '']) expect(parseImportField(key), key).toBeNull()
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

  it('suggests Geburtsort, Staatsangehörigkeit, Familiensprache and „Eltern sind“ by their usual headings', () => {
    for (const heading of ['Nationalität', 'Staatsangehörigkeit', 'Staatsbürgerschaft', 'Nationalität/ ggf. 2. Staatsangehörigkeit']) {
      expect(suggest([heading]).mapping, heading).toEqual(['nationality'])
    }
    for (const heading of ['2. Staatsangehörigkeit', 'Zweite Staatsangehörigkeit']) expect(suggest([heading]).mapping, heading).toEqual(['secondNationality'])
    for (const heading of ['Muttersprache', 'Familiensprache', 'Vorrangige Familiensprache', 'Sprache']) {
      expect(suggest([heading]).mapping, heading).toEqual(['familyLanguage'])
    }
    for (const heading of ['Familienstand', 'Familienstand der Eltern']) expect(suggest([heading]).mapping, heading).toEqual(['parentsStatus'])
    expect(suggest(['Geburtsort', 'Geburtsdatum']).mapping).toEqual(['birthPlace', 'birthDate'])
    expect(suggest(['Mutter', 'Muttersprache']).mapping).toEqual(['contact1.name', 'familyLanguage'])
  })

  it('suggests the Krankenkasse by its usual headings, not on a sheet of Bezugspersonen or for a parent', () => {
    for (const heading of ['Krankenkasse', 'Krankenversicherung', 'KK']) expect(suggest([heading]).mapping, heading).toEqual(['healthInsurance'])
    expect(suggest(['Krankenkasse Mutter']).mapping).toEqual([null])
    expect(suggestChildImportMapping(['Krankenkasse', 'E-Mail'], QUESTIONS, {}, 'Eltern').mapping).toEqual([null, 'contact1.email'])
  })

  it('keeps a parent\'s column, the Herkunftsland and a yes/no column apart from them', () => {
    const headings = [
      'Nationalität Mutter', 'Staatsangehörigkeit Vater', 'Geburtsort Mutter', 'Konfession / Nationalität', 'Herkunftsland', 'Alleinerziehend',
      'Familienstand Mutter', 'Eltern',
    ]
    expect(suggest(headings).mapping).toEqual(['contact1.nationality', 'contact2.nationality', null, null, 'originCountry', 'singleParent', null, null])
    // On a sheet of Bezugspersonen the bare words are the parent's; the family's words and „… Kind“ stay the child's.
    const onSheet = (list: string[]) => suggestChildImportMapping(list, QUESTIONS, {}, 'Bezugspersonen').mapping
    expect(onSheet(['Konfession / Nationalität', 'Nationalität', '2. Staatsangehörigkeit', 'Muttersprache', 'Sprache', 'Geburtsort'])).toEqual([null, 'contact1.nationality', null, null, null, null])
    // Each row there is one person: its „Familienstand“ is not „Eltern sind“.
    expect(onSheet(['Familienstand', 'Alleinerziehend', 'Konfession', 'Beruf'])).toEqual([null, null, 'contact1.denomination', 'contact1.occupation'])
    expect(onSheet(['Familiensprache', 'Familienstand der Eltern', 'Nationalität Kind'])).toEqual(['familyLanguage', 'parentsStatus', 'nationality'])
  })

  it('knows further usual headings', () => {
    for (const heading of ['Staatsangeh.', 'Nationalität 1', 'Nationalität/Staatsangehörigkeit']) expect(suggest([heading]).mapping, heading).toEqual(['nationality'])
    expect(suggest(['Erstsprache', 'Geb.-Ort']).mapping).toEqual(['familyLanguage', 'birthPlace'])
  })

  it('takes the K of another programme\'s export off only in front of a field of the child', () => {
    expect(suggest(['KNachname', 'KVorname', 'KGeburtstag', 'KOrt']).mapping).toEqual(['lastName', 'firstName', 'birthDate', 'city'])
    expect(suggest(['Konfession', 'KKonfession']).mapping).toEqual(['denomination', null])
    expect(suggest(['Kinderarzt', 'KK', 'Kind', 'Kontakt', 'Kosten', 'KBeruf']).mapping).toEqual(['pediatricianName', 'healthInsurance', 'fullName', null, null, null])
  })

  it('knows the Erziehungspersonen in every usual writing', () => {
    for (const heading of ['1EP Nachname', 'EP1 Nachname', 'EP 1 Nachname', '1. EP Nachname', 'Erziehungsperson 1 Nachname']) {
      expect(suggest([heading]).mapping, heading).toEqual(['contact1.lastName'])
    }
    expect(suggest(['2EP Status', '2. EP Telefon dienstlich', '4EP Nachname']).mapping).toEqual(['contact2.relation', 'contact2.phoneWork', null])
  })

  it('takes „Straße“ for the street alone beside a house number or a column with both', () => {
    expect(suggest(['Straße']).mapping).toEqual(['street'])
    expect(suggest(['Straße', 'Hausnr.']).mapping).toEqual(['streetName', 'houseNumber'])
    expect(suggest(['Straße', 'Straße/Hnr.', '1EP Straße', '1EP Hausnr.']).mapping).toEqual(['streetName', 'street', 'contact1.streetName', 'contact1.houseNumber'])
  })

  it('offers and suggests the protected fields and the Bankdaten only to those who may take them over', () => {
    const headings = ['Vorname', 'Geburtsort', 'IBAN', 'Mutter', 'Beruf Mutter', 'Familienstand']
    const none = { restricted: false, bank: false }
    expect(suggestChildImportMapping(headings, [], {}, '', none).mapping).toEqual(['firstName', null, null, 'contact1.name', null, null])
    expect(suggestChildImportMapping(headings, [], { iban: 'iban' }, '', { restricted: true, bank: false }).mapping)
      .toEqual(['firstName', 'birthPlace', null, 'contact1.name', 'contact1.occupation', 'parentsStatus'])
    const keys = childImportFields([], none).map(field => field.key)
    expect(keys.filter(key => /nationality|birthPlace|denomination|address|occupation|iban|parents|sibling|care(Time|Request)/i.test(key))).toEqual(['address'])
  })

  it('takes „Lfd. Nummer“ as the Kind-Nummer only where no other sheet is numbered differently', () => {
    expect(suggest(['Lfd. Nummer']).mapping).toEqual(['childNumber'])
    expect(suggestChildImportMapping(['Lfd. Nummer'], [], {}, 'Stammdaten').mapping).toEqual([null])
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

describe('several sheets', () => {
  it('offers the Kind-Nummer to find a child, suggested for headings that name a child\'s number only', () => {
    expect(childImportFields([]).find(field => field.key === 'childNumber')).toEqual({ key: 'childNumber', label: 'Kind-Nummer (nur zum Zuordnen)', group: 'Stammdaten' })
    expect(suggestChildImportMapping(['Kind-Nr.', 'Kindernummer', 'Nr.', 'ID'], []).mapping).toEqual(['childNumber', null, null, null])
  })

  it('suggests Bezugsperson 1 for plain headings on a sheet of Bezugspersonen, the child\'s own columns stay the child\'s', () => {
    for (const name of ['Eltern', 'Bezugspersonen', 'Kontakte', 'Abholberechtigte', 'Notfallkontakte']) expect(isContactSheetName(name), name).toBe(true)
    for (const name of ['Stammdaten', 'Gesundheit', 'Tabelle1', '']) expect(isContactSheetName(name), name).toBe(false)
    const headings = ['Kind-Nr.', 'Vorname Kind', 'Name', 'Telefon', 'Handy', 'Telefon Arbeit', 'E-Mail', 'Beziehung', 'Abholberechtigt', 'Sorgeberechtigt', 'Tel. Vater']
    expect(suggestChildImportMapping(headings, [], {}, 'Eltern').mapping).toEqual([
      'childNumber', 'firstName', 'contact1.name', 'contact1.phoneHome', 'contact1.phoneMobile', 'contact1.phoneWork', 'contact1.email',
      'contact1.relation', 'contact1.mayPickUp', 'contact1.isGuardian', 'contact2.phoneHome',
    ])
    // Street, PLZ, Ort … there are the person's own address; „Adresse Kind“ and „KOrt“ stay the child's, a Stadtteil is nobody's.
    expect(suggestChildImportMapping(['Name', 'Straße', 'Hausnr.', 'PLZ', 'Ort', 'Adresse', 'Stadtteil', 'Adresse Kind', 'KOrt'], [], {}, 'Eltern').mapping).toEqual([
      'contact1.name', 'contact1.streetName', 'contact1.houseNumber', 'contact1.zip', 'contact1.city', 'contact1.address', null, 'address', 'city',
    ])
    expect(suggestChildImportMapping(['Straße/Hnr.', 'Wohnort', 'Anschrift'], [], {}, 'Kontakte').mapping).toEqual(['contact1.street', 'contact1.city', 'contact1.address'])
    expect(suggestChildImportMapping(['Straße', 'PLZ', 'Ort'], [], {}, 'Kinder').mapping).toEqual(['street', 'zip', 'city'])
    // Elsewhere a plain „Name“ is the child's, „Telefon“ nobody's.
    expect(suggestChildImportMapping(['Name', 'Telefon'], [], {}, 'Gesundheit').mapping).toEqual(['fullName', null])
  })

  it('reads „Mama / Papa“ behind a ja and suggests the tick columns of a question that asks it', () => {
    expect(['ja', 'x', 'nein', '', 'ja (Mama)', 'x Papa', 'Mama', 'Papa', 'beide', 'Mama und Papa', 'ja (Mama, Papa)', '✓ (Vater)', 'nein (Mama)', 'Oma', 'vielleicht']
      .map(parseConsentAnswer)).toEqual([
      { value: true, mother: false, father: false }, { value: true, mother: false, father: false }, { value: false, mother: false, father: false }, null,
      { value: true, mother: true, father: false }, { value: true, mother: false, father: true }, { value: true, mother: true, father: false },
      { value: true, mother: false, father: true }, { value: true, mother: true, father: true }, { value: true, mother: true, father: true },
      { value: true, mother: true, father: true }, { value: true, mother: false, father: true }, INVALID, INVALID, INVALID,
    ])
    // A question mark is a doubt; a tick column takes its own parent's word.
    expect(['ja?', 'Mama?', 'x ?'].map(parseConsentAnswer)).toEqual([INVALID, INVALID, INVALID])
    expect(['?', 'ja?', 'nein ?'].map(parseYesNo)).toEqual([INVALID, INVALID, INVALID])
    expect(['x', 'nein', '', 'Mama', 'Mutter', 'Papa', 'Mama?'].map(text => parseConsentTick(text, 'mother'))).toEqual([true, false, null, true, true, INVALID, INVALID])
    expect(parseConsentTick('Vater', 'father')).toBe(true)
    const questions: ChildImportQuestion[] = [
      { id: 4, text: 'Kontaktaufnahme über WhatsApp', short: 'Kontakt WhatsApp', parentsChoice: true },
      { id: 5, text: 'Fotos über WhatsApp versenden', short: 'Fotos WhatsApp', parentsChoice: true },
      { id: 6, text: 'Fotos über Signal versenden', short: 'Fotos Signal' },
    ]
    expect(parseImportField('consent:5:mother')).toEqual({ kind: 'consentParent', questionId: 5, parent: 'mother' })
    expect(parseImportField('consent:5:oma')).toBeNull()
    expect(childImportFields(questions).filter(field => field.group === 'Einwilligungen').map(field => field.key)).toEqual([
      'consent:4', 'consent:4:mother', 'consent:4:father', 'consent:5', 'consent:5:mother', 'consent:5:father', 'consent:6',
    ])
    const headings = [
      'Fotos WhatsApp Mama', 'Kontaktaufnahme über WhatsApp für Papa', 'Fotos Signal Mama', 'WhatsApp Mama', 'Tel. Mutter', 'Fotos WhatsApp',
      'WhatsApp Kontakt (Mama)', 'Kontakt Vater',
    ]
    // „WhatsApp Mama“ names two questions, Signal asks no parents, „Kontakt Vater“ is no question: no guess. „Tel.
    // Mutter“ stays the Bezugsperson's.
    expect(suggestChildImportMapping(headings, questions).mapping).toEqual([
      'consent:5:mother', 'consent:4:father', null, null, 'contact1.phoneHome', 'consent:5', 'consent:4:mother', null,
    ])
  })

  it('remembers by heading – on a sheet of Bezugspersonen by heading on such a sheet –, never by a sheet\'s name', () => {
    const remembered = {
      'bezugspersonenblatt|name': 'contact2.name', name: 'fullName', 'bezugspersonenblatt|notiz': '', telefon: 'contact1.phoneHome',
      'kinder|notiz': 'allergies',
    } as const
    // Any sheet of Bezugspersonen („Eltern“, „Kontakte“) takes those of such a sheet; „nicht übernehmen“ stays.
    expect(suggestChildImportMapping(['Name', 'Notiz', 'Telefon'], [], remembered, 'Eltern')).toEqual({ mapping: ['contact2.name', null, 'contact1.phoneHome'], remembered: true })
    expect(suggestChildImportMapping(['Name', 'Notiz'], [], remembered, 'Kontakte').mapping).toEqual(['contact2.name', null])
    // Any other sheet, and a CSV file, the heading alone; a key with a sheet's name is never read.
    expect(suggestChildImportMapping(['Name', 'Notiz'], [], remembered, 'Kinder').mapping).toEqual(['fullName', 'note'])
    expect(suggestChildImportMapping(['Name'], [], remembered).mapping).toEqual(['fullName'])
    expect(contactSheetKey('Tel. Mutter')).toBe('bezugspersonenblatt|telmutter')
    expect(['telefon', 'bezugspersonenblatt|name'].every(isRememberedKey)).toBe(true)
    expect(isRememberedKey('miasonne|vorname')).toBe(false)
  })

  it('knows a heading only when it is made of words of the fields: nothing that may be a child\'s data', () => {
    const headings = [
      'Vorname', 'Name Kind', 'Geb.-Datum', 'Lfd. Nummer', 'KNachname', '1EP Status', '2. EP Telefon dienstlich', 'Tel. Mutter', 'Handynummer Vater', 'E-Mail Mama',
      'Bezugsperson 3 Handy', 'Beziehung zum Kind', 'Telefon', 'Abholberechtigt', 'IBAN', 'Bank Kontoinhaber', 'Fotos aufhängen', 'Einwilligung Sonnenschutz',
    ]
    for (const heading of headings) expect(isKnownHeading(foldHeading(heading), QUESTIONS), heading).toBe(true)
    expect(isKnownHeading(contactSheetKey('Name'), QUESTIONS)).toBe(true)
    const values = [
      // „Stelter“ holds „tel“, „Mutter-Meier“ a parent's word, the last ones a field's word: the loose patterns would take them.
      'Anna Sonne', 'Mia', 'Anna Stelter', 'Anna Mutter-Meier', 'Mama Anna', 'DE89 3704 0044 0532 0130 00', 'Lastschrift', 'Commerzbank', 'M-2024-001', '12',
      'Hauptstr. 12', 'Heidelberg', 'verheiratet', 'Notfallkontakt Berta', 'Fotos aufhängen nur Mia', 'Lieblingsessen', '',
    ]
    for (const value of values) {
      expect(isKnownHeading(foldHeading(value), QUESTIONS), value).toBe(false)
      expect(isKnownHeading(contactSheetKey(value), QUESTIONS), value).toBe(false)
    }
  })

  it('takes a row for empty when only the Kind-Nummer or columns left out hold a value', () => {
    const mapping = ['childNumber', null, 'firstName', 'allergies']
    expect([['7', '', '', ''], ['', 'x', '', ''], ['7', 'x', ' ', '-'], ['', '', '', '']].map(row => isEmptyImportRow(row, mapping))).toEqual([true, true, true, true])
    expect([['7', '', 'Mia', ''], ['', '', '', 'Nüsse']].map(row => isEmptyImportRow(row, mapping))).toEqual([false, false])
  })

  it('says how a sheet finds its children, and what each sheet still lacks', () => {
    const main = ['childNumber', 'firstName', 'lastName', 'birthDate']
    expect(sheetMatchMode(['childNumber', 'contact1.name'], main)).toBe('number')
    expect(sheetMatchMode(['childNumber', 'fullName'], ['firstName', 'lastName', 'birthDate'])).toBe('name')
    expect(sheetMatchMode(['firstName', 'lastName', 'allergies'], main)).toBe('name')
    expect(sheetMatchMode(['childNumber', 'allergies'], ['fullName', 'birthDate'])).toBeNull()
    expect(sheetMatchMode(['firstName', 'allergies'], main)).toBeNull()
    const sheets = [
      { name: 'Stammdaten', mapping: ['fullName', 'birthDate'] },
      { name: 'Eltern', mapping: ['childNumber', 'contact1.name'] },
      { name: 'Gesundheit', mapping: ['allergies'] },
      { name: 'Notizen', mapping: ['firstName', 'note'] },
      { name: 'Fotos', mapping: ['firstName', 'lastName', 'consent:7'] },
    ]
    expect(importSheetProblems(sheets, 0)).toEqual([
      { sheet: 1, text: 'Blatt „Eltern“ – Zuordnung zum Kind fehlt: die Kind-Nummer steht nur hier – bitte auch im Hauptblatt die Spalte „Kind-Nummer“ zuordnen oder hier Vorname und Nachname (oder „Name“)' },
      { sheet: 2, text: 'Blatt „Gesundheit“ – Zuordnung zum Kind fehlt: bitte Vorname und Nachname des Kindes (oder „Name“) zuordnen oder eine „Kind-Nummer“, die auch im Hauptblatt steht' },
      { sheet: 3, text: 'Blatt „Notizen“ – Zuordnung zum Kind fehlt: zum Vornamen fehlt der Nachname des Kindes (oder eine „Kind-Nummer“, die auch im Hauptblatt steht)' },
    ])
    expect(importSheetProblems(sheets, 4).find(problem => problem.sheet === 4)).toEqual({ sheet: 4, text: 'Hauptblatt „Fotos“ – noch zuordnen: Geburtsdatum' })
    expect(importSheetProblems([sheets[0]!], 0)).toEqual([])
  })

  it('suggests as the Hauptblatt the first sheet with a name and a birth date', () => {
    expect(defaultMainSheet([['childNumber', 'contact1.name'], ['firstName', 'lastName', 'birthDate'], ['fullName', 'birthDate']])).toBe(1)
    expect(defaultMainSheet([['allergies'], ['contact1.name']])).toBe(0)
  })
})

describe('the help texts', () => {
  const handbook = readFileSync('content/handbuch/05-kinder.md', 'utf8')
  const section = handbook.slice(handbook.indexOf('{#kinder-uebernehmen}'), handbook.indexOf('\n## ', handbook.indexOf('{#kinder-uebernehmen}')))
  const betrieb = readFileSync('docs/BETRIEB.md', 'utf8')
  const chapter = betrieb.slice(betrieb.indexOf('## 37. Kinder aus einer Excel-Liste übernehmen'), betrieb.indexOf('\n## 38.'))

  it('explain several sheets, the Hauptblatt, the Kind-Nummer and several rows on an „Eltern“ sheet – no longer „only the first sheet“', () => {
    for (const text of [section, chapter]) {
      expect(text).toContain('Hauptblatt')
      expect(text).toContain('Kind-Nummer')
      expect(text).toContain('Eltern')
      expect(text).not.toMatch(/nur das \*{0,2}erste Tabellenblatt/)
    }
    expect(section).toContain('mehrere Zeilen')
    expect(chapter).toContain('20 Tabellenblätter')
  })
})

describe('Staatsangehörigkeiten and „Eltern sind“', () => {
  it('reads whole numbers and what says nothing', () => {
    expect(['2', '2,00', '0', 'keine', 'nein', '', '-', 'zwei', '2,5', '31', 'Tom', 'ja'].map(text => parseImportCount(text, 30)))
      .toEqual([2, 2, 0, 0, 0, null, null, INVALID, INVALID, INVALID, INVALID, INVALID])
    expect(['keine', 'Nein', 'nichts bekannt', '-', 'keine Milch', 'Brille'].map(saysNothingKnown)).toEqual([true, true, true, false, false, false])
    expect(['', '-', '–', 'k. A.', 'k.A.', 'keine Angabe', 'keine', 'KA', 'nein'].map(isBlankCell)).toEqual([true, true, true, true, true, true, false, false, false])
  })

  it('splits a cell at /, comma, semicolon and „und“, each one once', () => {
    for (const text of ['deutsch / türkisch', 'deutsch, türkisch', 'deutsch;türkisch', 'deutsch und türkisch', ' deutsch  Und  türkisch ', 'deutsch / türkisch / Deutsch']) {
      expect(splitNationalities(text), text).toEqual(['deutsch', 'türkisch'])
    }
    expect(splitNationalities('')).toEqual([])
    expect(splitNationalities(' - ')).toEqual([])
    expect(splitNationalities('deutsch / -')).toEqual(['deutsch'])
    for (const text of ['keine', 'nein', 'k. A.', 'keine Angabe', '-']) expect(splitNationalities(`deutsch\n${text}`), text).toEqual(['deutsch'])
    for (const text of ['deutsch & türkisch', 'deutsch + türkisch', 'deutsch u. türkisch', 'deutsch&türkisch']) expect(splitNationalities(text), text).toEqual(['deutsch', 'türkisch'])
    expect(splitNationalities('Burundi')).toEqual(['Burundi'])
    expect(splitNationalities('a, b und c')).toEqual(['a', 'b', 'c'])
  })

  it('keeps the name of one country together', () => {
    expect(splitNationalities('Bosnien und Herzegowina')).toEqual(['Bosnien und Herzegowina'])
    expect(splitNationalities('deutsch / Bosnien und Herzegowina')).toEqual(['deutsch', 'Bosnien und Herzegowina'])
    expect(splitNationalities('Syrien, Arabische Republik')).toEqual(['Syrien, Arabische Republik'])
    for (const country of ['China, Volksrepublik', 'Tansania, Vereinigte Republik', 'Venezuela, Bolivarische Republik', 'Korea, Demokratische Volksrepublik', 'Bosnien & Herzegowina']) {
      expect(splitNationalities(country), country).toEqual([country])
      expect(splitNationalities(`deutsch, ${country}`), country).toEqual(['deutsch', country])
      expect(splitNationalities(`${country} / deutsch`), country).toEqual([country, 'deutsch'])
    }
    expect(splitNationalities('deutsch, Bosnien und Herzegowina und türkisch')).toEqual(['deutsch', 'Bosnien und Herzegowina', 'türkisch'])
    expect(splitNationalities('deutsch, Republik Moldau')).toEqual(['deutsch', 'Republik Moldau'])
    expect(splitNationalities('Deutschland, Tschechische Republik')).toEqual(['Deutschland', 'Tschechische Republik'])
  })

  it('reads „Eltern sind“ with the usual variants; „ledig“ alone and unknown words are none', () => {
    const cases: Record<string, string | null> = {
      'verheiratet': 'married', 'verh.': 'married', 'zusammenlebend': 'cohabiting', 'zusammen lebend': 'cohabiting', 'ledig, zusammenlebend': 'cohabiting',
      'getrennt lebend': 'separated', 'Getrennt': 'separated', 'geschieden': 'divorced', 'gesch.': 'divorced', 'allein erziehend': 'single_parent',
      'verwitwet': 'widowed', '': null, '-': null, 'getr. lebend': 'separated', 'LG': 'cohabiting', 'led., alleinerz.': 'single_parent', 'ledig / alleinerziehend': 'single_parent',
    }
    for (const [text, status] of Object.entries(cases)) expect(parseParentsStatus(text), text).toBe(status)
    for (const text of ['ledig', 'ja', 'getrennt?', 'verheiratet / geschieden', 'verheiratet / getrennt lebend', 'led.', 'x']) expect(parseParentsStatus(text), text).toBe(INVALID)
  })
})
