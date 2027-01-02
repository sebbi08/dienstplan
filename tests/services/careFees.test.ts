import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  careFeeLetters, careTypeFees, childDocuments, childGroupChanges, childMoves, children, documentTypes, facilities, facilityContacts,
} from '../../server/db/schema'
import {
  careFeeBulkList, careFeeDraft, careFeeSettings, createCareFeeLetter, createCareFeeVersion, deleteCareFeeLetter, deleteCareFeeVersion, discardCareFeeLetter,
  getCareFeeLetter, getLetterSettings, listCareFeeLetters, replaceEarlierLetters, saveLetterSettings, setCareFeeMonthMode, storeCareFeeLetterPdf, updateCareFeeVersion,
  type CareFeeLetterInput,
} from '../../server/services/careFees'
import { createCareType, deleteCareType } from '../../server/services/careTypes'
import { finalLetter, oldLetterLines, originalLetterTemplate, startLetterEntries, type LetterTemplateLine } from '../../shared/domain/letterTexts'
import { ServiceError } from '../../server/lib/errors'
import type { LetterSettingsInput, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const fee = (validFrom: string, parentFeeCents: number, mealFeeCents = 0, mealsIncluded = true) =>
  ({ validFrom, parentFeeCents, mealFeeCents, mealsIncluded })
const PDF = Buffer.from('%PDF-1.7\n%test\n')

describe('prices of the Betreuungsformen', () => {
  let db: Db
  let careTypeId: number
  beforeEach(() => {
    db = createTestDb()
    careTypeId = createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 }).id
  })

  it('lists the month rule (voller Monat by default) and each care type’s prices oldest first', () => {
    createCareFeeVersion(db, 1, careTypeId, fee('2025-09-01', 52000, 11000))
    createCareFeeVersion(db, 1, careTypeId, fee('2024-09-01', 50900, 10000))
    const settings = careFeeSettings(db, 1)
    expect(settings.monthMode).toBe('full')
    expect(settings.careTypes).toEqual([{
      id: careTypeId, name: 'Ganztags',
      versions: [expect.objectContaining({ validFrom: '2024-09-01', parentFeeCents: 50900 }), expect.objectContaining({ validFrom: '2025-09-01', parentFeeCents: 52000 })],
    }])
  })

  it('changes and deletes a price; one price per day', () => {
    const created = createCareFeeVersion(db, 1, careTypeId, fee('2025-01-01', 40000))
    expect(errorCode(() => createCareFeeVersion(db, 1, careTypeId, fee('2025-01-01', 1)))).toBe('care_fee_day_taken')
    const other = createCareFeeVersion(db, 1, careTypeId, fee('2025-09-01', 41000))
    expect(errorCode(() => updateCareFeeVersion(db, 1, other.id, fee('2025-01-01', 1)))).toBe('care_fee_day_taken')
    expect(updateCareFeeVersion(db, 1, created.id, fee('2025-01-01', 45000, 9000, false)))
      .toMatchObject({ parentFeeCents: 45000, mealFeeCents: 9000, mealsIncluded: false })
    deleteCareFeeVersion(db, 1, created.id)
    expect(careFeeSettings(db, 1).careTypes[0]!.versions.map(version => version.id)).toEqual([other.id])
  })

  it('refuses invalid amounts and days', () => {
    for (const input of [fee('2025-02-30', 1), fee('2025-01-01', -1), fee('2025-01-01', 1.5), fee('2025-01-01', 10_000_000), fee('2025-01-01', 1, -3)]) {
      expect(errorCode(() => createCareFeeVersion(db, 1, careTypeId, input))).toBe('care_fee_invalid')
    }
  })

  it('keeps every facility to its own care types and prices', () => {
    const other = addFacility(db, 'Andere Kita')
    const created = createCareFeeVersion(db, 1, careTypeId, fee('2025-01-01', 40000))
    expect(errorCode(() => createCareFeeVersion(db, other, careTypeId, fee('2025-01-01', 1)))).toBe('care_type_not_found')
    expect(errorCode(() => updateCareFeeVersion(db, other, created.id, fee('2025-01-01', 1)))).toBe('care_fee_not_found')
    expect(errorCode(() => deleteCareFeeVersion(db, other, created.id))).toBe('care_fee_not_found')
    expect(careFeeSettings(db, other).careTypes).toEqual([])
  })

  it('sets the month rule and refuses an unknown one', () => {
    expect(setCareFeeMonthMode(db, 1, 'half15')).toBe('half15')
    expect(careFeeSettings(db, 1).monthMode).toBe('half15')
    expect(errorCode(() => setCareFeeMonthMode(db, 1, 'weekly'))).toBe('care_fee_mode_invalid')
  })

  it('deletes the prices with their care type', () => {
    createCareFeeVersion(db, 1, careTypeId, fee('2025-01-01', 40000))
    deleteCareType(db, 1, careTypeId)
    expect(db.select().from(careTypeFees).all()).toEqual([])
  })
})

describe('letter settings', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  const input = (overrides: Partial<LetterSettingsInput> = {}): LetterSettingsInput => ({
    name: 'Kita Sonne', address: 'Hauptstr. 1\n12345 Musterstadt', phone: '06221 1', email: 'kita@example.org', website: '',
    bank: 'Sparkasse', iban: 'DE00 1', bic: 'SPKA', extra: '', place: 'Musterstadt', signer: 'Anna Leitung',
    headItems: [], senderItems: ['name', 'address'], footItems: ['name', 'address', 'phone', 'email', 'bank', 'iban', 'bic'],
    margins: { top: 50, bottom: 40, left: 25, right: 20 }, ...overrides,
  })

  it('starts from the facility’s Kontakt, with empty head and foot and the default margins', () => {
    db.update(facilities).set({ street: 'Am Park 3', postalCode: '69115', city: 'Heidelberg', managerName: 'Frau Berg', website: 'kita.de' })
      .where(eq(facilities.id, 1)).run()
    db.insert(facilityContacts).values([
      { facilityId: 1, kind: 'phone', value: '0170 traeger', belongsTo: 'traeger', sortOrder: 0 },
      { facilityId: 1, kind: 'phone', value: '06221 kita', belongsTo: 'facility', sortOrder: 1 },
      { facilityId: 1, kind: 'email', value: 'leitung@kita.de', belongsTo: 'leitung', sortOrder: 2 },
    ]).run()
    expect(getLetterSettings(db, 1)).toMatchObject({
      saved: false, address: 'Am Park 3\n69115 Heidelberg', phone: '06221 kita', email: 'leitung@kita.de', website: 'kita.de',
      place: 'Heidelberg', signer: 'Frau Berg', headItems: [], senderItems: ['name', 'address'], footItems: [],
      margins: { top: 50, bottom: 40, left: 25, right: 20 },
    })
  })

  it('stores trimmed texts, the chosen parts in their order and the margins', () => {
    const saved = saveLetterSettings(db, 1, input({ name: '  Kita  Sonne ', address: ' Hauptstr. 1 \n\n 12345 Musterstadt ', headItems: ['phone', 'name'], margins: { top: 45, bottom: 30, left: 20, right: 15 } }), null)
    expect(saved).toMatchObject({ saved: true, name: 'Kita Sonne', address: 'Hauptstr. 1\n\n12345 Musterstadt', headItems: ['phone', 'name'], margins: { top: 45, bottom: 30, left: 20, right: 15 } })
    expect(saveLetterSettings(db, 1, input({ footItems: [] }), null).footItems).toEqual([])
    // Another facility keeps its own.
    const other = addFacility(db, 'Andere Kita')
    expect(getLetterSettings(db, other).saved).toBe(false)
  })

  it('keeps an own standard text per facility, and null for the original one', () => {
    expect(getLetterSettings(db, 1).careFeeTexts).toBeNull()
    const own: LetterTemplateLine[] = [
      { kind: 'subject', text: ' Beiträge [Jahr] \r\nfür [Name des Kindes] ' }, { kind: 'text', text: '  ' }, { kind: 'text', text: 'Bitte aufbewahren.' },
    ]
    const stored: LetterTemplateLine[] = [
      { kind: 'address', text: 'An Familie [Nachname des Kindes]\n[Adresse des Kindes]' },
      { kind: 'subject', text: 'Beiträge [Jahr]\nfür [Name des Kindes]' }, { kind: 'text', text: 'Bitte aufbewahren.' },
    ]
    expect(saveLetterSettings(db, 1, input({ careFeeTexts: own }), null).careFeeTexts).toEqual(stored)
    // Left out (a page still open from before): the text stays. Another facility keeps the original one.
    expect(saveLetterSettings(db, 1, input({ name: 'Neu' }), null)).toMatchObject({ name: 'Neu', careFeeTexts: stored })
    expect(getLetterSettings(db, addFacility(db, 'Andere Kita')).careFeeTexts).toBeNull()
    // „Ursprünglichen Text wiederherstellen“, or the original text typed again.
    expect(saveLetterSettings(db, 1, input({ careFeeTexts: null }), null).careFeeTexts).toBeNull()
    expect(saveLetterSettings(db, 1, input({ careFeeTexts: originalLetterTemplate() }), null).careFeeTexts).toBeNull()
  })

  it('refuses a standard text with a misspelled placeholder, naming it, and one that is too long', () => {
    const refused = (careFeeTexts: LetterTemplateLine[]) => {
      try {
        saveLetterSettings(db, 1, input({ careFeeTexts }), null)
      }
      catch (error) {
        return error instanceof ServiceError ? { status: error.statusCode, code: error.code, ...error.details } : error
      }
    }
    expect(refused([{ kind: 'born', text: 'geboren am [Geburtsdatm]' }])).toEqual({ status: 400, code: 'letter_placeholder_unknown', kind: 'born', placeholder: 'Geburtsdatm' })
    expect(refused([{ kind: 'text', text: '[Jahr' }])).toMatchObject({ code: 'letter_placeholder_bracket' })
    expect(refused([{ kind: 'text', text: 'x'.repeat(1001) }])).toMatchObject({ code: 'letter_texts_too_long' })
    expect(refused([{ kind: 'logo' as never, text: 'x' }])).toMatchObject({ code: 'letter_texts_invalid' })
    expect(refused([])).toMatchObject({ code: 'letter_texts_invalid' })
    expect(getLetterSettings(db, 1).saved).toBe(false)
  })

  it('refuses unknown or repeated parts, wrong margins and too long texts', () => {
    expect(errorCode(() => saveLetterSettings(db, 1, input({ headItems: ['logo' as never] }), null))).toBe('letter_items_invalid')
    expect(errorCode(() => saveLetterSettings(db, 1, input({ footItems: ['name', 'name'] }), null))).toBe('letter_items_invalid')
    expect(errorCode(() => saveLetterSettings(db, 1, input({ margins: { top: 4, bottom: 40, left: 25, right: 20 } }), null))).toBe('letter_margin_invalid')
    expect(errorCode(() => saveLetterSettings(db, 1, input({ margins: { top: 50, bottom: 121, left: 25, right: 20 } }), null))).toBe('letter_margin_invalid')
    expect(errorCode(() => saveLetterSettings(db, 1, input({ extra: 'x'.repeat(301) }), null))).toBe('letter_text_too_long')
  })
})

describe('the letter of a child', () => {
  let db: Db
  let leitung: SessionUser
  let careTypeId: number
  let childId: number
  const draft = (id = childId, year = 2025, period: { from: string; to: string } | null = null, viewer = asChildViewer(leitung)) =>
    careFeeDraft(db, viewer, id, year, period, '2026-01-15')
  const letterInput = (overrides: Partial<CareFeeLetterInput> = {}): CareFeeLetterInput => ({
    year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne\nHauptstr. 1\n12345 Musterstadt',
    salutation: 'Sehr geehrte Familie Sonne,', childWord: 'daughter', parentTotalCents: 610800, monthlyParentCents: 50900,
    mealTotalCents: 0, monthlyMealCents: 10000, mealsIncluded: true, mealsOnTopMonthlyCents: 0, mealsOnTopMonths: '', place: 'Musterstadt',
    signer: 'Anna Leitung', ...overrides,
  })
  const NOW = new Date('2026-01-15T10:00:00Z')

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin')
    careTypeId = createCareType(db, 1, { name: 'Ganztags', start: 420, end: 1020 }).id
    createCareFeeVersion(db, 1, careTypeId, fee('2024-09-01', 50900, 10000))
    childId = addChild(db, 1, { firstName: 'Mia', lastName: 'Sonne', birthDate: '2023-08-22', entryDate: '2024-09-01', careTypeId })
    db.update(children).set({ address: 'Hauptstr. 1, 12345 Musterstadt' }).where(eq(children.id, childId)).run()
  })

  it('computes the example letter: 6.108,00 € for 2025, meals included', () => {
    const result = draft()
    expect(result).toMatchObject({
      careTypeName: 'Ganztags', monthMode: 'full', defaultPeriod: { from: '2025-01-01', to: '2025-12-31' },
      warnings: { noCareType: false, noPeriod: false, missingMonths: [], mixedMeals: false, careTypeChanged: false, movedIn: null, movedOut: null },
      existingLetter: null,
    })
    expect(result.content).toMatchObject({
      year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne\nHauptstr. 1\n12345 Musterstadt',
      salutation: 'Sehr geehrte Familie Sonne,', childWord: 'child', childFirstName: 'Mia', childBirthDate: '2023-08-22',
      parentTotalCents: 610800, monthlyParentCents: 50900, monthlyMealCents: 10000, mealsIncluded: true,
    })
    expect(result.calculation.months).toHaveLength(12)
  })

  it('names the child by the record’s Geschlecht; a stored letter keeps its word', () => {
    db.update(children).set({ gender: 'girl' }).where(eq(children.id, childId)).run()
    expect(draft().content.childWord).toBe('daughter')
    const id = createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput({ childWord: 'child' }), NOW)
    db.update(children).set({ gender: 'boy' }).where(eq(children.id, childId)).run()
    expect(draft().content.childWord).toBe('son')
    expect(getCareFeeLetter(db, asChildViewer(leitung), id, NOW).content.childWord).toBe('child')
    db.update(children).set({ gender: null }).where(eq(children.id, childId)).run()
    expect(draft().content.childWord).toBe('child')
  })

  it('follows the entry, the leaving and the facility’s month rule', () => {
    const late = addChild(db, 1, { lastName: 'Mond', entryDate: '2025-09-22', careTypeId })
    expect(draft(late).content.parentTotalCents).toBe(4 * 50900)
    setCareFeeMonthMode(db, 1, 'half15')
    expect(draft(late).content.parentTotalCents).toBe(3 * 50900 + 25450)
    const left = addChild(db, 1, { lastName: 'Stern', entryDate: '2023-09-01', leftOn: '2025-07-10', careTypeId })
    expect(draft(left).defaultPeriod).toEqual({ from: '2025-01-01', to: '2025-07-10' })
    expect(draft(left).content.parentTotalCents).toBe(6 * 50900 + 25450)
  })

  it('counts the months in this facility only (a record moved in)', () => {
    db.update(children).set({ facilitySince: '2025-04-01' }).where(eq(children.id, childId)).run()
    expect(draft().defaultPeriod).toEqual({ from: '2025-04-01', to: '2025-12-31' })
    expect(draft().content.parentTotalCents).toBe(9 * 50900)
  })

  it('computes a period changed by hand inside the year, and refuses one outside', () => {
    expect(draft(childId, 2025, { from: '2025-03-01', to: '2025-05-31' }).content).toMatchObject({ from: '2025-03-01', parentTotalCents: 3 * 50900 })
    for (const period of [{ from: '2024-12-01', to: '2025-01-31' }, { from: '2025-05-01', to: '2025-04-01' }]) {
      expect(errorCode(() => draft(childId, 2025, period))).toBe('care_fee_period_invalid')
    }
  })

  it('warns about a child without care type, without care in the year and about months without a price', () => {
    const noType = addChild(db, 1, { lastName: 'Ohne' })
    expect(draft(noType).warnings).toEqual({
      noCareType: true, noPeriod: false, missingMonths: [], mixedMeals: false, careTypeChanged: false, movedIn: null, movedOut: null,
    })
    expect(draft(noType).content.parentTotalCents).toBe(0)
    expect(draft(childId, 2023).warnings.noPeriod).toBe(true)
    expect(draft(childId, 2023).calculation.months).toEqual([])
    expect(draft(childId, 2024).warnings.missingMonths).toEqual([])
    const lateType = createCareType(db, 1, { name: 'Halbtags', start: 420, end: 750 }).id
    createCareFeeVersion(db, 1, lateType, fee('2025-04-01', 30000))
    const missing = addChild(db, 1, { lastName: 'Lücke', entryDate: '2024-01-01', careTypeId: lateType })
    expect(draft(missing).warnings.missingMonths).toEqual([1, 2, 3])
    expect(draft(missing).content.parentTotalCents).toBe(9 * 30000)
  })

  it('adds the meals paid on top when they are not included', () => {
    const own = createCareType(db, 1, { name: 'Krippe', start: 420, end: 960 }).id
    createCareFeeVersion(db, 1, own, fee('2025-01-01', 40000, 9000, false))
    const child = addChild(db, 1, { lastName: 'Kern', entryDate: '2024-01-01', careTypeId: own })
    expect(draft(child).content).toMatchObject({
      mealsIncluded: false, mealTotalCents: 108000, monthlyMealCents: 9000, parentTotalCents: 480000, mealsOnTopMonthlyCents: 9000, mealsOnTopMonths: '',
    })
  })

  it('names the months of meals paid on top when the price changed in the year, and warns', () => {
    const own = createCareType(db, 1, { name: 'Krippe', start: 420, end: 960 }).id
    createCareFeeVersion(db, 1, own, fee('2024-09-01', 40900, 10000, false))
    createCareFeeVersion(db, 1, own, fee('2025-09-01', 50900, 10000, true))
    const child = addChild(db, 1, { lastName: 'Kern', entryDate: '2024-01-01', careTypeId: own })
    const result = draft(child)
    expect(result.warnings.mixedMeals).toBe(true)
    expect(result.content).toMatchObject({
      parentTotalCents: 8 * 40900 + 4 * 50900, mealTotalCents: 80000, mealsOnTopMonthlyCents: 10000, mealsOnTopMonths: 'Januar bis August',
      mealsIncluded: true, monthlyMealCents: 10000,
    })
  })

  it('warns that the current care type is used when it changed in the year', () => {
    db.update(children).set({ careTypeReviewSince: '2025-09-01' }).where(eq(children.id, childId)).run()
    expect(draft().warnings.careTypeChanged).toBe(true)
    expect(draft(childId, 2026).warnings.careTypeChanged).toBe(false)
    db.update(children).set({ careTypeReviewSince: null }).where(eq(children.id, childId)).run()
    db.insert(childGroupChanges).values({ childId, groupId: null, fromDate: '2025-08-01', keepCareType: false, appliedAt: '2025-08-01T03:00:00Z', createdAt: '2025-07-01T10:00:00Z' }).run()
    expect(draft().warnings.careTypeChanged).toBe(true)
  })

  it('shares the month of a move with the other facility (no entry, no exit) and says so', () => {
    const other = addFacility(db, 'Kita Mond')
    const old = addChild(db, other, { lastName: 'Sonne', entryDate: '2024-09-01', leftOn: '2025-03-19', careTypeId })
    db.update(children).set({ facilitySince: '2025-03-20' }).where(eq(children.id, childId)).run()
    db.insert(childMoves).values({
      fromChildId: old, toChildId: childId, fromFacilityId: other, toFacilityId: 1, fromFacilityName: 'Kita Mond', toFacilityName: 'Kita Sonne',
      date: '2025-03-20', childName: 'Mia Sonne', birthDate: '2023-08-22', protocol: '', createdAt: '2025-03-20T08:00:00Z',
    }).run()
    // „voller Monat“: March belongs to the old facility.
    const moved = draft()
    expect(moved.warnings.movedIn).toEqual({ date: '2025-03-20', facility: 'Kita Mond' })
    expect(moved.calculation.months[0]).toMatchObject({ month: 3, share: 0, parentCents: 0 })
    expect(moved.content.parentTotalCents).toBe(9 * 50900)
    setCareFeeMonthMode(db, 1, 'half15')
    expect(draft().content.parentTotalCents).toBe(9 * 50900)
    // The old facility counts by its own rule: „tagesgenau“ there (19 of 31 days), the rest of March here.
    setCareFeeMonthMode(db, other, 'daily')
    expect(draft().content.parentTotalCents).toBe(9 * 50900 + 50900 - Math.round(50900 * 19 / 31))
    setCareFeeMonthMode(db, other, 'full')
    // A period changed by hand that does not start on the move day is an ordinary entry.
    expect(draft(childId, 2025, { from: '2025-03-21', to: '2025-12-31' }).content.parentTotalCents).toBe(9 * 50900 + 25450)
    // The old record (another facility, seen from its Leitung): March in full, and the move named.
    const otherLeitung = addUser(db, 'leitung2', 'admin', null, other)
    createCareFeeVersion(db, other, createCareType(db, other, { name: 'Ganztags', start: 420, end: 1020 }).id, fee('2024-09-01', 50900, 10000))
    const before = careFeeDraft(db, asChildViewer(otherLeitung, other), old, 2025, null, '2026-01-15')
    expect(before.warnings.movedOut).toEqual({ date: '2025-03-20', facility: 'Kita Sonne' })
    expect(before.defaultPeriod).toEqual({ from: '2025-01-01', to: '2025-03-19' })
  })

  it('counts an ordinary entry when the old record had left before the move (no stay was ended)', () => {
    const other = addFacility(db, 'Kita Mond')
    const old = addChild(db, other, { lastName: 'Sonne', entryDate: '2024-09-01', leftOn: '2025-02-10', careTypeId })
    db.update(children).set({ facilitySince: '2025-03-20' }).where(eq(children.id, childId)).run()
    db.insert(childMoves).values({
      fromChildId: old, toChildId: childId, fromFacilityId: other, toFacilityId: 1, fromFacilityName: 'Kita Mond', toFacilityName: 'Kita Sonne',
      date: '2025-03-20', childName: 'Mia Sonne', birthDate: '2023-08-22', protocol: '', createdAt: '2025-03-20T08:00:00Z',
    }).run()
    // March is not billed by the old record (it left in February): here it counts by the entry rule, and the hint says so.
    expect(draft().warnings.movedIn).toEqual({ date: '2025-03-20', facility: 'Kita Mond', gap: true })
    expect(careFeeDraft(db, asChildViewer(addUser(db, 'leitung2', 'admin', null, other), other), old, 2025, null, '2026-01-15').warnings.movedOut)
      .toEqual({ date: '2025-03-20', facility: 'Kita Sonne', gap: true })
    expect(draft().content.parentTotalCents).toBe(10 * 50900)
    setCareFeeMonthMode(db, 1, 'half15')
    expect(draft().content.parentTotalCents).toBe(9 * 50900 + 25450)
    // Left on the day before the move: the stay was ended by the move, the month is shared.
    db.update(children).set({ leftOn: '2025-03-19' }).where(eq(children.id, old)).run()
    expect(draft().content.parentTotalCents).toBe(9 * 50900)
  })

  it('is for Leitung and Träger in the office only, and never for another facility’s child', () => {
    const traeger = addUser(db, 'traeger', 'provider')
    expect(draft(childId, 2025, null, asChildViewer(traeger)).content.parentTotalCents).toBe(610800)
    const staff = addUser(db, 'mitarbeiter', 'observer', addEmployee(db, 'Berta'))
    expect(errorCode(() => draft(childId, 2025, null, asChildViewer(staff)))).toBe('forbidden')
    expect(errorCode(() => draft(childId, 2025, null, { ...asChildViewer(leitung), onTablet: true }))).toBe('forbidden')
    const other = addFacility(db, 'Andere Kita')
    const foreign = addChild(db, other, { lastName: 'Fremd' })
    expect(errorCode(() => draft(foreign))).toBe('child_not_found')
  })

  it('stores the letter as printed, with the layout of the letter settings then', () => {
    saveLetterSettings(db, 1, {
      ...getLetterSettings(db, 1), name: 'Kita Sonne', address: 'Hauptstr. 9\n12345 Musterstadt', phone: '06221 1',
      footItems: ['name', 'phone'], headItems: [], margins: { top: 45, bottom: 30, left: 25, right: 20 },
    }, leitung.id)
    const id = createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput({ address: ' An Familie Sonne \n\n Hauptstr. 1 ', salutation: ' Liebe Familie Sonne, ' }), NOW)
    const letter = getCareFeeLetter(db, asChildViewer(leitung), id, NOW)
    expect(letter.content).toMatchObject({ address: 'An Familie Sonne\nHauptstr. 1', salutation: 'Liebe Familie Sonne,', childFirstName: 'Mia', childWord: 'daughter' })
    expect(letter.layout).toEqual({ headLines: [], senderLine: 'Kita Sonne · Hauptstr. 9, 12345 Musterstadt', footLines: ['Kita Sonne · Tel. 06221 1'], margins: { top: 45, bottom: 30, left: 25, right: 20 } })
    // Later changes of the settings do not change a printed letter.
    saveLetterSettings(db, 1, { ...getLetterSettings(db, 1), footItems: [] }, leitung.id)
    expect(getCareFeeLetter(db, asChildViewer(leitung), id, NOW).layout.footLines).toEqual(['Kita Sonne · Tel. 06221 1'])
  })

  it('words the letter from the facility’s standard text and keeps the final texts with it', () => {
    const viewer = asChildViewer(leitung)
    expect(draft()).toMatchObject({ template: originalLetterTemplate(), child: { lastName: 'Sonne', address: 'Hauptstr. 1, 12345 Musterstadt' } })
    saveLetterSettings(db, 1, {
      ...getLetterSettings(db, 1), careFeeTexts: [
        { kind: 'address', text: 'Familie [Nachname des Kindes]' }, { kind: 'salutation', text: 'Liebe Familie [Nachname des Kindes],' },
        { kind: 'text', text: 'Beitrag [Jahr]: [Elternbeitrag gesamt]' },
      ],
    }, leitung.id)
    const own = draft()
    expect(own.content).toMatchObject({ address: 'Familie Sonne', salutation: 'Liebe Familie Sonne,' })
    expect(finalLetter(startLetterEntries(own.template), { content: own.content, child: own.child, layout: own.layout }).lines.map(line => line.text))
      .toEqual(['Liebe Familie Sonne,', 'Beitrag 2025: 6.108,00 €'])
    // As changed in the dialog: stored cleaned, with Kopf, Absender and Fußzeile; the values name the salutation as printed.
    const id = createCareFeeLetter(db, viewer, childId, letterInput({
      texts: {
        head: 'Kita Sonne\n\n Tel. 1 ', sender: 'Absender', foot: '',
        lines: [{ kind: 'salutation', text: 'Hallo [Jahr]!' }, { kind: 'text', text: ' <b>Zeile</b>\r\nzwei ' }, { kind: 'text', text: '  ' }],
      },
    }), NOW)
    const letter = getCareFeeLetter(db, viewer, id, NOW)
    expect(letter.texts).toEqual([{ kind: 'salutation', text: 'Hallo [Jahr]!' }, { kind: 'text', text: '<b>Zeile</b>\nzwei' }])
    expect(letter.layout).toMatchObject({ headLines: ['Kita Sonne', 'Tel. 1'], senderLine: 'Absender', footLines: [] })
    expect(letter.content).toMatchObject({ salutation: 'Hallo [Jahr]!', signer: '', parentTotalCents: 610800 })
    // A later standard text does not change it.
    saveLetterSettings(db, 1, { ...getLetterSettings(db, 1), careFeeTexts: null }, leitung.id)
    expect(getCareFeeLetter(db, viewer, id, NOW)).toEqual(letter)
  })

  it('words a letter sent without texts as before, and leaves the letters from before without texts', () => {
    const viewer = asChildViewer(leitung)
    const id = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    const letter = getCareFeeLetter(db, viewer, id, NOW)
    expect(letter.texts).toEqual(oldLetterLines(letter.content))
    db.update(careFeeLetters).set({ texts: null }).where(eq(careFeeLetters.id, id)).run()
    expect(getCareFeeLetter(db, viewer, id, NOW).texts).toBeNull()
    // The address and the salutation as they were sent, also with an own standard text; the same limits.
    const next = createCareFeeLetter(db, viewer, childId, letterInput({ address: 'Frau Sonne', salutation: 'Liebe Frau Sonne,', replace: true }), NOW)
    expect(getCareFeeLetter(db, viewer, next, NOW)).toMatchObject({ content: { address: 'Frau Sonne' }, texts: expect.arrayContaining([{ kind: 'salutation', text: 'Liebe Frau Sonne,' }]) })
    for (const more of [{ salutation: 'x'.repeat(1001) }, { address: 'x'.repeat(1001) }]) {
      expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ ...more, replace: true }), NOW))).toBe('letter_texts_too_long')
    }
  })

  it('refuses letter texts of unknown kinds, too many and too long ones', () => {
    const viewer = asChildViewer(leitung)
    const create = (lines: { kind: string; text: string }[], more = {}) =>
      errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ texts: { head: '', sender: '', foot: '', lines, ...more } }), NOW))
    const line = { kind: 'text', text: 'x' }
    expect(create([])).toBe('letter_texts_invalid')
    expect(create([{ kind: 'text', text: ' ' }])).toBe('letter_texts_invalid')
    expect(create([{ kind: 'address', text: 'x' }])).toBe('letter_texts_invalid')
    expect(create([{ kind: 'subject', text: 'x' }, { kind: 'subject', text: 'y' }])).toBe('letter_texts_invalid')
    expect(create([{ kind: 'text', text: 'x'.repeat(1001) }])).toBe('letter_texts_too_long')
    expect(create(Array.from({ length: 41 }, () => line))).toBe('letter_texts_too_long')
    expect(create(Array.from({ length: 6 }, () => ({ kind: 'text', text: 'x'.repeat(1000) })))).toBe('letter_texts_too_long')
    expect(create([line], { foot: 'x'.repeat(1001) })).toBe('letter_texts_too_long')
    expect(db.select().from(careFeeLetters).all()).toEqual([])
  })

  it('refuses invalid letter values', () => {
    const viewer = asChildViewer(leitung)
    expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ from: '2024-12-01' }), NOW))).toBe('care_fee_period_invalid')
    expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ parentTotalCents: -1 }), NOW))).toBe('care_fee_invalid')
    expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ childWord: 'cousin' }), NOW))).toBe('care_fee_invalid')
    expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput({ address: ' \n ' }), NOW))).toBe('care_fee_address_required')
  })

  it('refuses a letter on a restricted record but for the Träger', () => {
    db.update(children).set({ restrictedOn: '2026-01-01', restrictedBy: 'Träger' }).where(eq(children.id, childId)).run()
    expect(errorCode(() => createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput(), NOW))).toBe('child_restricted')
    const traeger = addUser(db, 'traeger', 'provider')
    expect(createCareFeeLetter(db, asChildViewer(traeger), childId, letterInput(), NOW)).toBeGreaterThan(0)
  })

  it('files the PDF copy in the child’s documents as „Betreuungskosten 2025“, also for a child who has left', () => {
    db.update(children).set({ leftOn: '2025-12-31' }).where(eq(children.id, childId)).run()
    const viewer = asChildViewer(leitung)
    const id = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    const documentId = storeCareFeeLetterPdf(db, viewer, id, PDF, NOW)
    const stored = db.select().from(childDocuments).where(eq(childDocuments.id, documentId)).get()!
    expect(stored).toMatchObject({
      childId, title: 'Betreuungskosten 2025', documentDate: '2026-01-15', confidential: true, mimeType: 'application/pdf',
      uploadedBy: leitung.id, uploadedAt: NOW.toISOString(), size: PDF.length,
    })
    const type = db.select().from(documentTypes).where(eq(documentTypes.id, stored.documentTypeId)).get()!
    expect(type).toMatchObject({ facilityId: 1, name: 'Betreuungskosten', confidentialDefault: true, important: false, required: false })
    expect(db.select().from(careFeeLetters).get()!.documentId).toBe(documentId)
    // The same letter again: its copy is replaced, never filed twice (and the type is created once).
    const again = Buffer.from('%PDF-1.7\n%again\n')
    expect(storeCareFeeLetterPdf(db, viewer, id, again, NOW)).toBe(documentId)
    expect(db.select().from(childDocuments).all()).toHaveLength(1)
    expect(db.select().from(childDocuments).get()!.size).toBe(again.length)
    expect(db.select().from(documentTypes).where(eq(documentTypes.name, 'Betreuungskosten')).all()).toHaveLength(1)
    expect(errorCode(() => storeCareFeeLetterPdf(db, viewer, id, Buffer.from('<html>'), NOW))).toBe('pdf_page_failed')
  })

  it('shows a letter only to Leitung and Träger of the child’s facility', () => {
    const id = createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput(), NOW)
    const other = addFacility(db, 'Andere Kita')
    const foreign = addUser(db, 'leitung2', 'admin', null, other)
    expect(errorCode(() => getCareFeeLetter(db, asChildViewer(foreign, other), id, NOW))).toBe('care_fee_letter_not_found')
    const staff = addUser(db, 'mitarbeiter', 'observer', addEmployee(db, 'Berta'))
    expect(errorCode(() => getCareFeeLetter(db, asChildViewer(staff), id, NOW))).toBe('forbidden')
    expect(errorCode(() => getCareFeeLetter(db, asChildViewer(leitung), id + 99, NOW))).toBe('care_fee_letter_not_found')
  })

  it('keeps one letter per year: a new one replaces the old one with its copy only when asked', () => {
    const viewer = asChildViewer(leitung)
    const first = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    storeCareFeeLetterPdf(db, viewer, first, PDF, NOW)
    expect(draft().existingLetter).toEqual({ id: first, letterDate: '2026-01-15' })
    expect(errorCode(() => createCareFeeLetter(db, viewer, childId, letterInput(), NOW))).toBe('care_fee_letter_exists')
    // Another year is another letter.
    const other = createCareFeeLetter(db, viewer, childId, letterInput({ year: 2024, from: '2024-09-01', to: '2024-12-31' }), NOW)
    // A new letter that does not fit on its page goes again: the printed one and its copy are untouched.
    discardCareFeeLetter(db, createCareFeeLetter(db, viewer, childId, letterInput({ replace: true }), NOW))
    expect(db.select({ id: careFeeLetters.id }).from(careFeeLetters).all().map(row => row.id).sort()).toEqual([first, other].sort())
    expect(db.select().from(childDocuments).all()).toHaveLength(1)
    const second = createCareFeeLetter(db, viewer, childId, letterInput({ replace: true, letterDate: '2026-01-20' }), NOW)
    expect(replaceEarlierLetters(db, second)).toEqual([first])
    expect(db.select({ id: careFeeLetters.id }).from(careFeeLetters).all().map(row => row.id).sort()).toEqual([other, second].sort())
    expect(db.select().from(childDocuments).all()).toEqual([])
    expect(listCareFeeLetters(db, viewer, childId, NOW)).toEqual([
      expect.objectContaining({ id: second, year: 2025, letterDate: '2026-01-20', documentId: null, createdBy: 'leitung', parentTotalCents: 610800 }),
      expect.objectContaining({ id: other, year: 2024, from: '2024-09-01', to: '2024-12-31' }),
    ])
  })

  it('deletes a letter with its copy, and deleting the copy deletes the letter', () => {
    const viewer = asChildViewer(leitung)
    const id = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    storeCareFeeLetterPdf(db, viewer, id, PDF, NOW)
    expect(deleteCareFeeLetter(db, viewer, id, NOW)).toEqual({ childId, year: 2025 })
    expect(db.select().from(careFeeLetters).all()).toEqual([])
    expect(db.select().from(childDocuments).all()).toEqual([])
    expect(errorCode(() => deleteCareFeeLetter(db, viewer, id, NOW))).toBe('care_fee_letter_not_found')
    // The other way round: the document deleted from the record takes the letter with it.
    const next = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    const documentId = storeCareFeeLetterPdf(db, viewer, next, PDF, NOW)
    db.delete(childDocuments).where(eq(childDocuments.id, documentId)).run()
    expect(db.select().from(careFeeLetters).all()).toEqual([])
    // A restricted record: only the Träger deletes.
    const kept = createCareFeeLetter(db, viewer, childId, letterInput(), NOW)
    db.update(children).set({ restrictedOn: '2026-01-01', restrictedBy: 'Träger' }).where(eq(children.id, childId)).run()
    expect(errorCode(() => deleteCareFeeLetter(db, viewer, kept, NOW))).toBe('child_restricted')
    expect(deleteCareFeeLetter(db, asChildViewer(addUser(db, 'traeger', 'provider')), kept, NOW).year).toBe(2025)
  })

  it('lists the children of a year for „Bescheinigungen drucken“ with the figures of the single letter', () => {
    const viewer = asChildViewer(leitung)
    const other = addFacility(db, 'Kita Mond')
    const group = addGroup(db, 1, 'Sonnen')
    const meals = createCareType(db, 1, { name: 'Krippe', start: 420, end: 960 }).id
    createCareFeeVersion(db, 1, meals, fee('2024-09-01', 40900, 10000, false))
    createCareFeeVersion(db, 1, meals, fee('2025-09-01', 50900, 10000, true))
    const mixed = addChild(db, 1, { lastName: 'Kern', entryDate: '2024-01-01', careTypeId: meals, groupId: group })
    const left = addChild(db, 1, { lastName: 'Ähre', entryDate: '2023-09-01', leftOn: '2025-07-10', careTypeId })
    const noType = addChild(db, 1, { lastName: 'Ohne', entryDate: '2025-09-22' })
    // Moved in from and moved away to the other facility within the year.
    const old = addChild(db, other, { lastName: 'Sonne', entryDate: '2024-09-01', leftOn: '2025-03-19' })
    setCareFeeMonthMode(db, other, 'daily')
    db.update(children).set({ facilitySince: '2025-03-20' }).where(eq(children.id, childId)).run()
    const gone = addChild(db, 1, { lastName: 'Weg', entryDate: '2024-09-01', leftOn: '2025-04-30', careTypeId })
    const move = { fromFacilityName: 'Kita Mond', toFacilityName: 'Kita Mond', childName: 'x', birthDate: '2023-08-22', protocol: '', createdAt: '2025-03-20T08:00:00Z' }
    db.insert(childMoves).values([
      { ...move, fromChildId: old, toChildId: childId, fromFacilityId: other, toFacilityId: 1, date: '2025-03-20' },
      { ...move, fromChildId: gone, toChildId: null, fromFacilityId: 1, toFacilityId: other, date: '2025-05-01' },
    ]).run()
    db.insert(childGroupChanges).values({ childId: left, groupId: null, fromDate: '2025-02-01', keepCareType: false, appliedAt: '2025-02-01T03:00:00Z', createdAt: '2025-01-01T10:00:00Z' }).run()
    // Not there in 2025: left before, enters later, only on the Vormerkliste.
    addChild(db, 1, { lastName: 'Früher', entryDate: '2020-09-01', leftOn: '2024-12-31' })
    addChild(db, 1, { lastName: 'Später', entryDate: '2026-01-01' })
    addChild(db, 1, { lastName: 'Liste', entryDate: '2025-01-01', admissionStatus: 'waitlist' })

    const list = careFeeBulkList(db, viewer, 2025, '2026-01-15')
    expect(list.children.map(child => child.childId)).toEqual([left, mixed, noType, childId, gone])
    for (const child of list.children) {
      const single = draft(child.childId)
      expect(child).toMatchObject({ content: single.content, warnings: single.warnings, child: single.child })
      expect({ template: list.template, layout: list.layout }).toEqual({ template: single.template, layout: single.layout })
    }
    const of = (id: number) => list.children.find(child => child.childId === id)!
    expect(of(mixed)).toMatchObject({ groupId: group, warnings: { mixedMeals: true }, content: { mealTotalCents: 80000 } })
    expect(of(left)).toMatchObject({ leftOn: '2025-07-10', warnings: { careTypeChanged: true }, content: { to: '2025-07-10' } })
    expect(of(noType).warnings.noCareType).toBe(true)
    expect(of(childId).warnings.movedIn).toEqual({ date: '2025-03-20', facility: 'Kita Mond' })
    expect(of(gone).warnings.movedOut).toEqual({ date: '2025-05-01', facility: 'Kita Mond' })
    expect(list.groups).toEqual([{ id: group, name: 'Sonnen' }])
    // A child that enters later this year has not been there yet.
    expect(careFeeBulkList(db, viewer, 2026, '2025-12-31').children).toEqual([])
    expect(careFeeBulkList(db, viewer, 1999, '2026-01-15').children).toEqual([])
    expect(errorCode(() => careFeeBulkList(db, { ...viewer, onTablet: true }, 2025, '2026-01-15'))).toBe('forbidden')
    expect(errorCode(() => careFeeBulkList(db, asChildViewer(addUser(db, 'mia', 'observer', addEmployee(db, 'Mia'))), 2025, '2026-01-15'))).toBe('forbidden')
  })

  it('reads the list with the same number of queries however many children there are', () => {
    const viewer = asChildViewer(leitung)
    const client = (db as unknown as { $client: { prepare: (sql: string) => unknown } }).$client
    const queries = () => {
      const spy = vi.spyOn(client, 'prepare')
      careFeeBulkList(db, viewer, 2025, '2026-01-15')
      const calls = spy.mock.calls.length
      spy.mockRestore()
      return calls
    }
    const one = queries()
    for (let index = 0; index < 150; index++) addChild(db, 1, { lastName: `Kind ${index}`, entryDate: '2024-09-01', careTypeId })
    expect(one).toBeGreaterThan(0)
    expect(queries()).toBe(one)
    expect(careFeeBulkList(db, viewer, 2025, '2026-01-15').children).toHaveLength(151)
  })

  it('goes with the child record', () => {
    createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput(), NOW)
    db.delete(children).where(eq(children.id, childId)).run()
    expect(db.select().from(careFeeLetters).all()).toEqual([])
  })
})
