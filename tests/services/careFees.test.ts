import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { careFeeLetters, careTypeFees, childDocuments, children, documentTypes, facilities, facilityContacts } from '../../server/db/schema'
import {
  careFeeDraft, careFeeSettings, createCareFeeLetter, createCareFeeVersion, deleteCareFeeVersion, getCareFeeLetter,
  getLetterSettings, saveLetterSettings, setCareFeeMonthMode, storeCareFeeLetterPdf, updateCareFeeVersion,
  type CareFeeLetterInput,
} from '../../server/services/careFees'
import { createCareType, deleteCareType } from '../../server/services/careTypes'
import type { LetterSettingsInput, SessionUser } from '../../shared/types/api'
import { addChild, addEmployee, addFacility, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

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
    mealTotalCents: 120000, monthlyMealCents: 10000, mealsIncluded: true, place: 'Musterstadt', signer: 'Anna Leitung', ...overrides,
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
      warnings: { noCareType: false, noPeriod: false, missingMonths: [] },
    })
    expect(result.content).toMatchObject({
      year: 2025, from: '2025-01-01', to: '2025-12-31', letterDate: '2026-01-15', address: 'An Familie Sonne\nHauptstr. 1\n12345 Musterstadt',
      salutation: 'Sehr geehrte Familie Sonne,', childWord: 'child', childFirstName: 'Mia', childBirthDate: '2023-08-22',
      parentTotalCents: 610800, monthlyParentCents: 50900, monthlyMealCents: 10000, mealsIncluded: true,
    })
    expect(result.calculation.months).toHaveLength(12)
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
    expect(draft(noType).warnings).toEqual({ noCareType: true, noPeriod: false, missingMonths: [] })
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
    expect(draft(child).content).toMatchObject({ mealsIncluded: false, mealTotalCents: 108000, monthlyMealCents: 9000, parentTotalCents: 480000 })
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
    // The type is created once.
    storeCareFeeLetterPdf(db, viewer, id, PDF, NOW)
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

  it('goes with the child record', () => {
    createCareFeeLetter(db, asChildViewer(leitung), childId, letterInput(), NOW)
    db.delete(children).where(eq(children.id, childId)).run()
    expect(db.select().from(careFeeLetters).all()).toEqual([])
  })
})
