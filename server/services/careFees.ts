import { and, asc, desc, eq, inArray, isNotNull, lt, max } from 'drizzle-orm'
import {
  CARE_FEE_DOCUMENT_TYPE, CARE_FEE_MAX_CENTS, CARE_FEE_MONTH_MODES, CHILD_WORDS, DEFAULT_LETTER_MARGINS, LETTER_ITEMS, childWordFor,
  LETTER_MARGIN_MAX, LETTER_MARGIN_MIN, LETTER_TEXT_MAX, MONTH_NAMES, careFeeDocumentTitle, computeCareFees, defaultCareFeePeriod,
  monthSpanLabel, letterFootLines, letterHeadLines, letterInlineLine, type CareFeeLetterContent, type CareFeeMonthMode,
  type ChildWord, type LetterItem, type LetterLayout, type LetterTexts,
} from '../../shared/domain/careFees'
import { addDays, isValidIsoDate, parseIsoDate, todayIso } from '../../shared/domain/dates'
import { CERTIFICATE_LETTER } from '../../shared/domain/certificateLetter'
import {
  CARE_FEE_LETTER, cleanLetterText, finalLetter, isOriginalTemplate, letterBlockLines, letterKindsValid, letterLengthProblem, LETTER_LINE_KINDS,
  letterTemplateProblem, letterValues, originalLetterTemplate, originalLetterText, startLetterEntries, templateAddress, templateText,
  type LetterDefinition, type LetterLine, type LetterTemplateLine, type LetterTextProblem,
} from '../../shared/domain/letterTexts'
import type { IsoDate } from '../../shared/domain/types'
import type {
  CareFeeBulkChildDto, CareFeeBulkListDto, CareFeeDraftDto, CareFeeLetterBatchDto, CareFeeLetterDto, CareFeeLetterListItemDto,
  CareFeeSettingsDto, CareFeeVersionDto, CareFeeVersionInput, LetterSettingsDto, LetterSettingsInput,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  careFeeLetters, careTypeFees, careTypes, childDocuments, childGroupChanges, childMoves, children, documentTypes, facilities,
  facilityContacts, groups, letterSettings, users,
} from '../db/schema'
import { asChildManager, type ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import type { ChildRow } from '../lib/childRecord'
import { assertNotRestricted, mayChangeRestricted } from '../lib/restriction'
import { assertCareType, listCareTypes } from './careTypes'
import { assertReadable, byName, readableChild } from './children'
import { settleDocumentReview } from './documentReview'

/**
 * Betreuungskosten (docs/BETRIEB.md „Betreuungskosten-Bescheinigung“): the prices of the facility's Betreuungsformen with
 * their start day and the facility's rule for the month of entry and exit (Einstellungen → Einrichtung, „Betreuungsformen
 * und Kosten“ in the facility's card: settings.facility, another facility's with settings.otherFacility), the letter
 * settings (Einstellungen → Einrichtung → „Briefe“, settings.facility), and the letter itself for a child: computed here, changed by hand in the dialog (its texts: shared/domain/letterTexts.ts), stored as printed with a PDF copy in the child's
 * documents (children.manage, only in the office). The calculation is shared/domain/careFees.ts.
 */

// ---- Prices and the month rule ----

function versionDto(row: typeof careTypeFees.$inferSelect): CareFeeVersionDto {
  return {
    id: row.id, careTypeId: row.careTypeId, validFrom: row.validFrom, parentFeeCents: row.parentFeeCents,
    mealFeeCents: row.mealFeeCents, mealsIncluded: row.mealsIncluded,
  }
}

/** The facility's month rule (default „voller Monat“). */
export function careFeeMonthModeOf(db: Db, facilityId: number): CareFeeMonthMode {
  return db.select({ mode: facilities.careFeeMonthMode }).from(facilities).where(eq(facilities.id, facilityId)).get()?.mode ?? 'full'
}

/** The facility's month rule and every care type's prices, oldest first. */
export function careFeeSettings(db: Db, facilityId: number): CareFeeSettingsDto {
  const types = listCareTypes(db, facilityId)
  const rows = types.length === 0 ? [] : db.select().from(careTypeFees)
    .where(inArray(careTypeFees.careTypeId, types.map(type => type.id))).orderBy(asc(careTypeFees.validFrom)).all()
  return {
    monthMode: careFeeMonthModeOf(db, facilityId),
    careTypes: types.map(type => ({ id: type.id, name: type.name, versions: rows.filter(row => row.careTypeId === type.id).map(versionDto) })),
  }
}

/** Sets the rule for the month of entry and exit (400 care_fee_mode_invalid for anything else). */
export function setCareFeeMonthMode(db: Db, facilityId: number, mode: string): CareFeeMonthMode {
  if (!(CARE_FEE_MONTH_MODES as readonly string[]).includes(mode)) throw new ServiceError(400, 'care_fee_mode_invalid')
  db.update(facilities).set({ careFeeMonthMode: mode as CareFeeMonthMode }).where(eq(facilities.id, facilityId)).run()
  return mode as CareFeeMonthMode
}

/** A real start day and amounts of 0 to CARE_FEE_MAX_CENTS whole cents (400 care_fee_invalid otherwise). */
function checkedVersion(input: CareFeeVersionInput): CareFeeVersionInput {
  const amount = (value: number) => Number.isInteger(value) && value >= 0 && value <= CARE_FEE_MAX_CENTS
  if (!isValidIsoDate(input.validFrom) || !amount(input.parentFeeCents) || !amount(input.mealFeeCents)) {
    throw new ServiceError(400, 'care_fee_invalid')
  }
  return input
}

/** A version of a care type of the facility; 404 care_fee_not_found otherwise. */
function loadVersion(db: Db, facilityId: number, id: number) {
  const row = db.select({ fee: careTypeFees }).from(careTypeFees).innerJoin(careTypes, eq(careTypes.id, careTypeFees.careTypeId))
    .where(and(eq(careTypeFees.id, id), eq(careTypes.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'care_fee_not_found')
  return row.fee
}

/** One price per care type and start day (409 care_fee_day_taken). */
function assertDayFree(db: Db, careTypeId: number, validFrom: IsoDate, exceptId: number | null): void {
  const other = db.select({ id: careTypeFees.id }).from(careTypeFees)
    .where(and(eq(careTypeFees.careTypeId, careTypeId), eq(careTypeFees.validFrom, validFrom))).get()
  if (other && other.id !== exceptId) throw new ServiceError(409, 'care_fee_day_taken')
}

/** A new price of a care type of the facility (404 care_type_not_found for another facility's). */
export function createCareFeeVersion(db: Db, facilityId: number, careTypeId: number, input: CareFeeVersionInput): CareFeeVersionDto {
  assertCareType(db, facilityId, careTypeId)
  const checked = checkedVersion(input)
  assertDayFree(db, careTypeId, checked.validFrom, null)
  return versionDto(db.insert(careTypeFees).values({ careTypeId, ...checked }).returning().get())
}

export function updateCareFeeVersion(db: Db, facilityId: number, id: number, input: CareFeeVersionInput): CareFeeVersionDto {
  const row = loadVersion(db, facilityId, id)
  const checked = checkedVersion(input)
  assertDayFree(db, row.careTypeId, checked.validFrom, id)
  return versionDto(db.update(careTypeFees).set(checked).where(eq(careTypeFees.id, id)).returning().get())
}

export function deleteCareFeeVersion(db: Db, facilityId: number, id: number): void {
  loadVersion(db, facilityId, id)
  db.delete(careTypeFees).where(eq(careTypeFees.id, id)).run()
}

// ---- Letter settings ----

/** The texts a new facility's letters start with: name, address, website, Ort and Leitung of its Kontakt, its first phone and e-mail. */
function letterDefaults(db: Db, facilityId: number): LetterSettingsInput {
  const facility = db.select().from(facilities).where(eq(facilities.id, facilityId)).get()
  const contacts = db.select({ kind: facilityContacts.kind, value: facilityContacts.value, belongsTo: facilityContacts.belongsTo })
    .from(facilityContacts).where(eq(facilityContacts.facilityId, facilityId))
    .orderBy(asc(facilityContacts.sortOrder), asc(facilityContacts.id)).all()
  const first = (kind: 'phone' | 'email') =>
    (contacts.find(contact => contact.kind === kind && contact.belongsTo === 'facility') ?? contacts.find(contact => contact.kind === kind))?.value ?? ''
  const place = [facility?.postalCode ?? '', facility?.city ?? ''].filter(Boolean).join(' ')
  return {
    name: facility?.name ?? '', address: [facility?.street ?? '', place].filter(Boolean).join('\n'), phone: first('phone'),
    email: first('email'), website: facility?.website ?? '', bank: '', iban: '', bic: '', extra: '', place: facility?.city ?? '',
    signer: facility?.managerName ?? '', headItems: [], senderItems: ['name', 'address'], footItems: [], margins: { ...DEFAULT_LETTER_MARGINS },
  }
}

/** A refused text: 400 with the text's kind and the placeholder's name, so the message can name them. */
function refuseText(problem: LetterTextProblem | null): void {
  if (problem) throw new ServiceError(400, problem.code, { kind: problem.kind, placeholder: problem.name })
}

/** The facility's letter settings; without a stored row the defaults from its Kontakt (`saved` false). */
export function getLetterSettings(db: Db, facilityId: number): LetterSettingsDto {
  const row = db.select().from(letterSettings).where(eq(letterSettings.facilityId, facilityId)).get()
  if (!row) return { ...letterDefaults(db, facilityId), careFeeTexts: null, certificateTexts: null, saved: false }
  return {
    name: row.name, address: row.address, phone: row.phone, email: row.email, website: row.website, bank: row.bank, iban: row.iban,
    bic: row.bic, extra: row.extra, place: row.place, signer: row.signer, headItems: [...row.headItems],
    senderItems: [...row.senderItems], footItems: [...row.footItems],
    margins: { top: row.marginTop, bottom: row.marginBottom, left: row.marginLeft, right: row.marginRight },
    careFeeTexts: row.careFeeTexts ?? null, certificateTexts: row.certificateTexts ?? null, saved: true,
  }
}

/** Known parts, each once, in the given order (400 letter_items_invalid). */
function checkedItems(items: readonly string[]): LetterItem[] {
  if (new Set(items).size !== items.length || items.some(item => !(LETTER_ITEMS as readonly string[]).includes(item))) {
    throw new ServiceError(400, 'letter_items_invalid')
  }
  return items as LetterItem[]
}

/**
 * The facility's own standard text of a letter as it is stored: cleaned, without empty own paragraphs, the address first (the original one when it is
 * missing or empty). null (nothing stored) when it is the original text. Refuses unknown kinds, too much text and
 * placeholders that do not exist (400 letter_placeholder_unknown, naming the placeholder).
 */
function checkedTemplate(input: readonly LetterTemplateLine[] | null, letter: LetterDefinition): LetterTemplateLine[] | null {
  if (input === null) return null
  const lines = input.map(line => ({ kind: line.kind, text: cleanLetterText(line.text) }))
  refuseText(letterTemplateProblem(lines, letter))
  const address = lines.find(line => line.kind === 'address')?.text || originalLetterText('address', letter)
  const template: LetterTemplateLine[] = [{ kind: 'address', text: address }, ...lines.filter(line => line.kind !== 'address' && line.text)]
  return isOriginalTemplate(template, letter) ? null : template
}

/** Stores the letter settings: trimmed texts of at most LETTER_TEXT_MAX characters, margins 5–120 mm, the standard texts (left out: as they are). */
export function saveLetterSettings(db: Db, facilityId: number, input: LetterSettingsInput, actorId: number | null, now: Date = new Date()): LetterSettingsDto {
  const text = (value: string, multiline = false) => {
    const trimmed = multiline ? value.split(/\r?\n/).map(line => line.trim()).join('\n').trim() : value.replace(/\s+/g, ' ').trim()
    if (trimmed.length > LETTER_TEXT_MAX) throw new ServiceError(400, 'letter_text_too_long')
    return trimmed
  }
  const margin = (value: number) => {
    if (!Number.isInteger(value) || value < LETTER_MARGIN_MIN || value > LETTER_MARGIN_MAX) throw new ServiceError(400, 'letter_margin_invalid')
    return value
  }
  const values = {
    name: text(input.name), address: text(input.address, true), phone: text(input.phone), email: text(input.email),
    website: text(input.website), bank: text(input.bank), iban: text(input.iban), bic: text(input.bic), extra: text(input.extra),
    place: text(input.place), signer: text(input.signer),
    headItems: checkedItems(input.headItems), senderItems: checkedItems(input.senderItems), footItems: checkedItems(input.footItems),
    marginTop: margin(input.margins.top), marginBottom: margin(input.margins.bottom), marginLeft: margin(input.margins.left),
    marginRight: margin(input.margins.right), updatedAt: now.toISOString(), updatedBy: actorId,
    ...(input.careFeeTexts === undefined ? {} : { careFeeTexts: checkedTemplate(input.careFeeTexts, CARE_FEE_LETTER) }),
    ...(input.certificateTexts === undefined ? {} : { certificateTexts: checkedTemplate(input.certificateTexts, CERTIFICATE_LETTER) }),
  }
  db.insert(letterSettings).values({ facilityId, ...values }).onConflictDoUpdate({ target: letterSettings.facilityId, set: values }).run()
  return getLetterSettings(db, facilityId)
}

/** Kopf, Absender, Fußzeile and margins a new letter starts with (kept with it as printed). */
export function letterLayoutOf(settings: LetterSettingsDto): LetterLayout {
  const texts: LetterTexts = settings
  return {
    headLines: letterHeadLines(settings.headItems, texts),
    senderLine: letterInlineLine(settings.senderItems, texts),
    footLines: letterFootLines(settings.footItems, texts),
    margins: { ...settings.margins },
  }
}

// ---- The letter of a child ----

/** Whoever runs the Leitung's child pages, in the office. */
function assertLetterViewer(viewer: ChildViewer): void {
  if (viewer.onTablet) throw new ServiceError(403, 'forbidden')
  asChildManager(viewer)
}

/** The child for a letter, the record as the record page reads it. */
function letterChild(db: Db, viewer: ChildViewer, childId: number, today: IsoDate) {
  assertLetterViewer(viewer)
  return readableChild(db, viewer, childId, today)
}

/** Of the records already read those the viewer may read (letterChild for a list). */
function readableOf(rows: ChildRow[], viewer: ChildViewer, today: IsoDate): ChildRow[] {
  return rows.filter((row) => {
    try {
      return !!assertReadable(row, viewer, today)
    }
    catch (error) {
      if (error instanceof ServiceError) return false
      throw error
    }
  })
}

/**
 * Everything the letters of these children of the facility for `year` are computed from, read once for all of them (the
 * list for „Bescheinigungen drucken“ has up to some 150 children); a single letter reads it for its one child.
 */
function draftSource(db: Db, facilityId: number, rows: readonly ChildRow[], year: number) {
  const ids = rows.map(row => row.id)
  const typeIds = [...new Set(rows.flatMap(row => (row.careTypeId === null ? [] : [row.careTypeId])))]
  const settings = getLetterSettings(db, facilityId)
  // Oldest first, so the latest move of a record wins.
  const movesIn = db.select({
    childId: childMoves.toChildId, date: childMoves.date, facility: childMoves.fromFacilityName, fromChildId: childMoves.fromChildId,
    fromFacilityId: childMoves.fromFacilityId,
  }).from(childMoves).where(inArray(childMoves.toChildId, ids)).orderBy(asc(childMoves.id)).all()
  const movesOut = db.select({ childId: childMoves.fromChildId, date: childMoves.date, facility: childMoves.toFacilityName })
    .from(childMoves).where(inArray(childMoves.fromChildId, ids)).orderBy(asc(childMoves.id)).all()
  const oldIds = movesIn.flatMap(move => (move.fromChildId === null ? [] : [move.fromChildId]))
  return {
    year, settings, template: settings.careFeeTexts ?? originalLetterTemplate(), layout: letterLayoutOf(settings), monthMode: careFeeMonthModeOf(db, facilityId),
    careTypeNames: new Map(db.select({ id: careTypes.id, name: careTypes.name }).from(careTypes).where(inArray(careTypes.id, typeIds)).all()
      .map(type => [type.id, type.name])),
    versions: db.select().from(careTypeFees).where(inArray(careTypeFees.careTypeId, typeIds)).all(),
    movedIn: new Map(movesIn.map(move => [move.childId, move])),
    movedOut: new Map(movesOut.map(move => [move.childId, move])),
    /** The leaving days of the old records of moved children (missing: the old record is deleted). */
    oldLeftOn: new Map(db.select({ id: children.id, leftOn: children.leftOn }).from(children).where(inArray(children.id, oldIds)).all()
      .map(row => [row.id, row.leftOn])),
    modes: new Map(db.select({ id: facilities.id, mode: facilities.careFeeMonthMode }).from(facilities).all().map(row => [row.id, row.mode])),
    careTypeChanges: db.select({ childId: childGroupChanges.childId, fromDate: childGroupChanges.fromDate }).from(childGroupChanges)
      .where(and(inArray(childGroupChanges.childId, ids), eq(childGroupChanges.keepCareType, false), isNotNull(childGroupChanges.appliedAt))).all(),
    // The newest letter of the year of each child (the last one wins).
    letters: new Map(db.select().from(careFeeLetters).where(and(inArray(careFeeLetters.childId, ids), eq(careFeeLetters.year, year)))
      .orderBy(asc(careFeeLetters.id)).all().map(letter => [letter.childId, letter])),
  }
}
type DraftSource = ReturnType<typeof draftSource>

/**
 * The computed letter of a child for `year` (children.manage, office; 404 child_not_found as the record): the period
 * from entry, leaving and move days (or `period`, changed by hand: both days in that year, from ≤ to, else 400
 * care_fee_period_invalid), the amounts by the child's Betreuungsform and the facility's month rule, the child word by
 * the record's „Geschlecht“ (childWordFor), the letter date today and the place and signer of the letter settings. The
 * address and the salutation come from the standard text (the facility's own or the original one), which goes with the
 * draft: the dialog words the letter from it. „Bescheinigungen drucken“ computes its letters the same way (draftOf).
 */
export function careFeeDraft(
  db: Db, viewer: ChildViewer, childId: number, year: number, period: { from: IsoDate; to: IsoDate } | null, today: IsoDate,
): CareFeeDraftDto {
  const child = letterChild(db, viewer, childId, today)
  if (period && (period.from > period.to || parseIsoDate(period.from).year !== year || parseIsoDate(period.to).year !== year)) {
    throw new ServiceError(400, 'care_fee_period_invalid')
  }
  return draftOf(draftSource(db, viewer.facilityId, [child], year), child, period, today)
}

/** The computed letter of one child of `source`, dated `letterDate`. */
function draftOf(source: DraftSource, child: ChildRow, period: { from: IsoDate; to: IsoDate } | null, letterDate: IsoDate): CareFeeDraftDto {
  const { year, settings, template, monthMode } = source
  const defaultPeriod = defaultCareFeePeriod(year, child)
  const chosen = period ?? defaultPeriod
  const careTypeName = child.careTypeId === null ? null : source.careTypeNames.get(child.careTypeId) ?? null
  const versions = source.versions.filter(version => version.careTypeId === child.careTypeId)
  // A move between facilities is no entry or exit: the month of the move is shared with the other record.
  const yearStart = `${year}-01-01`
  const yearEnd = `${year}-12-31`
  const inYear = (day: string | null) => day !== null && day >= yearStart && day <= yearEnd
  const movedIn = source.movedIn.get(child.id)
  const movedOut = source.movedOut.get(child.id)
  // Only a move that ended a running stay is shared: the old record's last day is the day before the move (a child
  // that had left before is moved as it is, and its new record counts an ordinary entry). The old record deleted since:
  // shared, as moves are made.
  const oldLeftOn = movedIn?.fromChildId == null ? undefined : source.oldLeftOn.get(movedIn.fromChildId)
  const endedStay = oldLeftOn === undefined || (movedIn !== undefined && oldLeftOn === addDays(movedIn.date, -1))
  // The same of this record when it moved away.
  const leftBefore = !!movedOut && child.leftOn !== null && child.leftOn < addDays(movedOut.date, -1)
  const moveIn = !!movedIn && !!chosen && chosen.from === movedIn.date && endedStay
  // The old facility counted its part of the month by its own rule (its current one; the own rule when it is gone).
  const oldMode = movedIn?.fromFacilityId == null ? monthMode : source.modes.get(movedIn.fromFacilityId) ?? 'full'
  const calculation = chosen
    ? computeCareFees({ from: chosen.from, to: chosen.to, versions, mode: monthMode, moveIn, oldMode })
    : computeCareFees({ from: yearStart, to: `${year - 1}-12-31`, versions, mode: monthMode })
  // The app keeps no history of the Betreuungsform: hints that it changed in the year (to be confirmed again since a day
  // of the year, or a group change of the year that did not keep it).
  const careTypeChanged = inYear(child.careTypeReviewSince)
    || source.careTypeChanges.some(change => change.childId === child.id && inYear(change.fromDate))
  const letterChildData = { lastName: child.lastName, address: child.address }
  const values: CareFeeLetterContent = {
    year, from: chosen?.from ?? `${year}-01-01`, to: chosen?.to ?? `${year}-12-31`, letterDate,
    address: '', salutation: '',
    childWord: childWordFor(child.gender), childFirstName: child.firstName, childBirthDate: child.birthDate,
    parentTotalCents: calculation.parentTotalCents, monthlyParentCents: calculation.monthlyParentCents,
    mealTotalCents: calculation.mealTotalCents, monthlyMealCents: calculation.monthlyMealCents, mealsIncluded: calculation.mealsIncluded,
    mealsOnTopMonthlyCents: calculation.mealsOnTopMonthlyCents,
    mealsOnTopMonths: calculation.mixedMeals ? monthSpanLabel(calculation.mealsOnTopMonths, MONTH_NAMES) : '',
    place: settings.place, signer: settings.signer,
  }
  const placeholders = letterValues(values, letterChildData)
  const content: CareFeeLetterContent = {
    ...values, address: templateAddress(template, placeholders), salutation: templateText(template, 'salutation', placeholders),
  }
  const existing = source.letters.get(child.id)
  return {
    childId: child.id, year, careTypeName, monthMode, defaultPeriod, calculation, content,
    warnings: {
      noCareType: careTypeName === null, noPeriod: chosen === null, missingMonths: careTypeName === null ? [] : calculation.missingMonths,
      mixedMeals: calculation.mixedMeals, careTypeChanged,
      movedIn: movedIn && inYear(movedIn.date) ? { date: movedIn.date, facility: movedIn.facility, ...(!endedStay && { gap: true as const }) } : null,
      movedOut: movedOut && inYear(movedOut.date) ? { date: movedOut.date, facility: movedOut.facility, ...(leftBefore && { gap: true as const }) } : null,
    },
    template, child: letterChildData, layout: source.layout,
    existingLetter: existing ? { id: existing.id, letterDate: existing.content.letterDate } : null,
  }
}

// ---- „Bescheinigungen drucken“: the letters of many children ----

/** Whether the child was in the facility in `year` up to today: a Vormerkung never, a later entry not yet. */
function thereIn(child: ChildRow, year: number, today: IsoDate): boolean {
  const period = child.admissionStatus === 'waitlist' ? null : defaultCareFeePeriod(year, child)
  return period !== null && period.from <= today
}

/**
 * The children of the facility who were there in `year` – also those who have left or were moved since – by last and first
 * name, each with its computed letter (the figures of careFeeDraft) and the letter of the year already printed
 * (children.manage, office).
 */
export function careFeeBulkList(db: Db, viewer: ChildViewer, year: number, today: IsoDate): CareFeeBulkListDto {
  assertLetterViewer(viewer)
  const rows = readableOf(db.select().from(children).where(eq(children.facilityId, viewer.facilityId)).all(), viewer, today)
    .filter(row => thereIn(row, year, today)).sort((a, b) => byName(a, b) || a.id - b.id)
  const source = draftSource(db, viewer.facilityId, rows, year)
  const groupRows = db.select({ id: groups.id, name: groups.name }).from(groups).where(eq(groups.facilityId, viewer.facilityId))
    .orderBy(asc(groups.sortOrder), asc(groups.id)).all()
  return {
    year, template: source.template, layout: source.layout, groups: groupRows,
    children: rows.map((row): CareFeeBulkChildDto => {
      const { content, warnings, child } = draftOf(source, row, null, today)
      const letter = source.letters.get(row.id)
      return {
        childId: row.id, lastName: row.lastName, firstName: row.firstName, groupId: row.groupId, leftOn: row.leftOn, content, warnings, child,
        locked: row.restrictedOn !== null && !mayChangeRestricted(viewer.permissions),
        letter: letter ? { id: letter.id, createdAt: letter.createdAt, documentId: letter.documentId, content: letter.content } : null,
      }
    }),
  }
}

/** The letter of the child and year as it is now, for the bulk print (404 as the record). */
export function existingCareFeeLetter(db: Db, viewer: ChildViewer, childId: number, year: number, now: Date = new Date()) {
  const child = letterChild(db, viewer, childId, todayIso(now))
  const letter = db.select({ id: careFeeLetters.id, documentId: careFeeLetters.documentId }).from(careFeeLetters)
    .where(and(eq(careFeeLetters.childId, childId), eq(careFeeLetters.year, year))).orderBy(desc(careFeeLetters.id)).get()
  return letter ? { ...letter, mayChange: child.restrictedOn === null || mayChangeRestricted(viewer.permissions) } : null
}

/**
 * The computed letter stored as it is, dated `letterDate` (the bulk print): everything is computed here, nothing comes
 * from the page but the child, the year and the day. 400 care_fee_not_in_year for a child who was not there.
 */
export function createComputedCareFeeLetter(
  db: Db, viewer: ChildViewer, childId: number, input: { year: number; letterDate: IsoDate; replace: boolean }, now: Date = new Date(),
): number {
  const today = todayIso(now)
  const child = letterChild(db, viewer, childId, today)
  if (!thereIn(child, input.year, today)) throw new ServiceError(400, 'care_fee_not_in_year')
  if (!isValidIsoDate(input.letterDate)) throw new ServiceError(400, 'care_fee_period_invalid')
  const { content } = draftOf(draftSource(db, viewer.facilityId, [child], input.year), child, null, input.letterDate)
  return createCareFeeLetter(db, viewer, childId, { ...content, replace: input.replace }, now)
}

/**
 * The stored letters `ids` for their common print page, by last and first name; those the viewer may not read (another
 * facility's) and deleted ones are only counted (`missing`), all of them: 404 care_fee_letter_not_found.
 */
export function careFeeLetterBatch(db: Db, viewer: ChildViewer, ids: readonly number[], now: Date = new Date()): CareFeeLetterBatchDto {
  assertLetterViewer(viewer)
  const wanted = [...new Set(ids)]
  const rows = db.select({ letter: careFeeLetters, child: children }).from(careFeeLetters).innerJoin(children, eq(children.id, careFeeLetters.childId))
    .where(and(inArray(careFeeLetters.id, wanted), eq(children.facilityId, viewer.facilityId))).all()
  const readable = new Set(readableOf(rows.map(row => row.child), viewer, todayIso(now)).map(child => child.id))
  const letters = rows.filter(row => readable.has(row.child.id)).sort((a, b) => byName(a.child, b.child) || a.child.id - b.child.id || a.letter.id - b.letter.id)
    .map(({ letter }) => letterDto(letter))
  if (!letters.length) throw new ServiceError(404, 'care_fee_letter_not_found')
  return { letters, missing: wanted.length - letters.length }
}

/** The newest letter of the child for `year` (a new one replaces it after asking), or null. */
function existingLetterOf(db: Db, childId: number, year: number): { id: number; letterDate: IsoDate } | null {
  const row = db.select({ id: careFeeLetters.id, content: careFeeLetters.content }).from(careFeeLetters)
    .where(and(eq(careFeeLetters.childId, childId), eq(careFeeLetters.year, year))).orderBy(desc(careFeeLetters.id)).get()
  return row ? { id: row.id, letterDate: row.content.letterDate } : null
}

/** The values of a letter as sent from the dialog (the child's name and birthday are the record's). */
export interface CareFeeLetterInput {
  year: number
  from: IsoDate
  to: IsoDate
  letterDate: IsoDate
  address: string
  salutation: string
  childWord: string
  parentTotalCents: number
  monthlyParentCents: number
  mealTotalCents: number
  monthlyMealCents: number
  mealsIncluded: boolean
  mealsOnTopMonthlyCents: number
  mealsOnTopMonths: string
  place: string
  signer: string
  /** The final texts of the letter; left out, the server words it from the standard text and the values. */
  texts?: { head: string; sender: string; foot: string; lines: { kind: string; text: string }[] }
  /** A letter of the same year exists: replace it (its PDF copy too); without, 409 care_fee_letter_exists. */
  replace?: boolean
}

/**
 * „Drucken / PDF“: stores the letter as printed (children.manage, office; not on a restricted record but by the Träger,
 * 409 child_restricted) with its final texts, Kopf, Absender and Fußzeile and the margins of the letter settings now;
 * returns its id for the print page. The period lies in the letter's year, from ≤ to (400 care_fee_period_invalid);
 * amounts 0 to CARE_FEE_MAX_CENTS (400 care_fee_invalid); an address is needed (400 care_fee_address_required); the
 * texts are plain text of known kinds with limits (400 letter_texts_invalid, letter_texts_too_long). One letter per child
 * and year: an existing one is replaced – with its PDF copy – only with `replace` (else 409 care_fee_letter_exists). The
 * old one stays until the caller has the new one's PDF: then replaceEarlierLetters, else discardCareFeeLetter – so a
 * letter that is refused or fails never costs the one already printed (server/lib/careFeeLetterPrint.ts).
 */
export function createCareFeeLetter(db: Db, viewer: ChildViewer, childId: number, input: CareFeeLetterInput, now: Date = new Date()): number {
  const today = todayIso(now)
  const child = letterChild(db, viewer, childId, today)
  assertNotRestricted(child, viewer.permissions, 'child_restricted')
  const { year } = input
  if (input.from > input.to || parseIsoDate(input.from).year !== year || parseIsoDate(input.to).year !== year || !isValidIsoDate(input.letterDate)) {
    throw new ServiceError(400, 'care_fee_period_invalid')
  }
  const amounts = [input.parentTotalCents, input.monthlyParentCents, input.mealTotalCents, input.monthlyMealCents, input.mealsOnTopMonthlyCents]
  if (amounts.some(value => !Number.isInteger(value) || value < 0 || value > CARE_FEE_MAX_CENTS)) throw new ServiceError(400, 'care_fee_invalid')
  if (!(CHILD_WORDS as readonly string[]).includes(input.childWord)) throw new ServiceError(400, 'care_fee_invalid')
  const settings = getLetterSettings(db, viewer.facilityId)
  const address = letterBlockLines(input.address).join('\n')
  if (!address) throw new ServiceError(400, 'care_fee_address_required')
  const values: CareFeeLetterContent = {
    year, from: input.from, to: input.to, letterDate: input.letterDate, address, salutation: input.salutation.trim(),
    childWord: input.childWord as ChildWord, childFirstName: child.firstName, childBirthDate: child.birthDate,
    parentTotalCents: input.parentTotalCents, monthlyParentCents: input.monthlyParentCents, mealTotalCents: input.mealTotalCents,
    monthlyMealCents: input.monthlyMealCents, mealsIncluded: input.mealsIncluded, mealsOnTopMonthlyCents: input.mealsOnTopMonthlyCents,
    mealsOnTopMonths: input.mealsOnTopMonths.trim(), place: input.place.trim(), signer: input.signer.trim(),
  }
  const { texts, layout } = printedTexts(values, input.texts, settings, child)
  if (!input.replace && existingLetterOf(db, childId, year)) throw new ServiceError(409, 'care_fee_letter_exists')
  // The stored values name the salutation and the signer as printed, so they never contradict the texts.
  const lineOf = (kind: LetterLine['kind']) => texts.find(line => line.kind === kind)?.text ?? ''
  const content = { ...values, salutation: lineOf('salutation'), signer: lineOf('signer') }
  return db.insert(careFeeLetters).values({ childId, year, content, layout, texts, createdBy: viewer.id, createdAt: now.toISOString() })
    .returning({ id: careFeeLetters.id }).get().id
}

/** The final texts and the layout of a new letter: as sent, or – none sent – worded from the standard text. */
function printedTexts(
  content: CareFeeLetterContent, input: CareFeeLetterInput['texts'], settings: LetterSettingsDto, child: { lastName: string; address: string },
): { texts: LetterLine[]; layout: LetterLayout } {
  const layout = letterLayoutOf(settings)
  const checkLength = (texts: LetterLine[], { headLines, senderLine, footLines }: Omit<LetterLayout, 'margins'>) => refuseText(letterLengthProblem([
    { kind: 'head', text: headLines.join('\n') }, { kind: 'sender', text: senderLine }, { kind: 'address', text: content.address },
    ...texts, { kind: 'foot', text: footLines.join('\n') },
  ]))
  if (!input) {
    // The salutation as it was sent (the address is the content's anyway).
    const entries = startLetterEntries(settings.careFeeTexts ?? originalLetterTemplate())
      .map(entry => (entry.kind === 'salutation' ? { ...entry, own: content.salutation } : entry))
    const texts = finalLetter(entries, { content, child, layout }).lines.map(({ kind, text }) => ({ kind, text }))
    checkLength(texts, layout)
    return { texts, layout }
  }
  if (!letterKindsValid(input.lines, LETTER_LINE_KINDS)) throw new ServiceError(400, 'letter_texts_invalid')
  const texts = (input.lines as LetterLine[]).map(({ kind, text }) => ({ kind, text: cleanLetterText(text) })).filter(line => line.text)
  if (!texts.length) throw new ServiceError(400, 'letter_texts_invalid')
  const parts = { headLines: letterBlockLines(input.head), senderLine: letterBlockLines(input.sender).join(' · '), footLines: letterBlockLines(input.foot) }
  checkLength(texts, parts)
  return { texts, layout: { ...parts, margins: layout.margins } }
}

/**
 * The new letter stays: the earlier letters of its child and year go with their PDF copies. Returns their ids (the route
 * logs each).
 */
export function replaceEarlierLetters(db: Db, letterId: number): number[] {
  const letter = db.select({ childId: careFeeLetters.childId, year: careFeeLetters.year }).from(careFeeLetters).where(eq(careFeeLetters.id, letterId)).get()
  if (!letter) return []
  const earlier = db.select({ id: careFeeLetters.id, documentId: careFeeLetters.documentId }).from(careFeeLetters)
    .where(and(eq(careFeeLetters.childId, letter.childId), eq(careFeeLetters.year, letter.year), lt(careFeeLetters.id, letterId))).all()
  db.transaction((tx) => { for (const old of earlier) removeLetter(tx, letter.childId, old) })
  return earlier.map(old => old.id)
}

/** Whether the new letter is to take the place of an earlier one of its child and year (replaceEarlierLetters). */
export function replacesEarlierLetter(db: Db, letterId: number): boolean {
  const letter = db.select({ childId: careFeeLetters.childId, year: careFeeLetters.year }).from(careFeeLetters).where(eq(careFeeLetters.id, letterId)).get()
  return !!letter && !!db.select({ id: careFeeLetters.id }).from(careFeeLetters)
    .where(and(eq(careFeeLetters.childId, letter.childId), eq(careFeeLetters.year, letter.year), lt(careFeeLetters.id, letterId))).get()
}

/** The new letter does not fit on its page or has no PDF: it goes again, an earlier one of the year is untouched. */
export function discardCareFeeLetter(db: Db, letterId: number): void {
  db.delete(careFeeLetters).where(eq(careFeeLetters.id, letterId)).run()
}

/** Whether the letter is still there (somebody else may have replaced it while it was rendered). */
export const careFeeLetterExists = (db: Db, letterId: number): boolean =>
  !!db.select({ id: careFeeLetters.id }).from(careFeeLetters).where(eq(careFeeLetters.id, letterId)).get()

/** Deletes a letter with its PDF copy (the document's deletion takes the letter with it). */
function removeLetter(db: Db, childId: number, letter: { id: number; documentId: number | null }) {
  if (letter.documentId !== null) {
    db.delete(childDocuments).where(eq(childDocuments.id, letter.documentId)).run()
    settleDocumentReview(db, childId)
  }
  db.delete(careFeeLetters).where(eq(careFeeLetters.id, letter.id)).run()
}

/** The letters of a child, newest first, for the dialog (children.manage, office). */
export function listCareFeeLetters(db: Db, viewer: ChildViewer, childId: number, now: Date = new Date()): CareFeeLetterListItemDto[] {
  letterChild(db, viewer, childId, todayIso(now))
  const rows = db.select({
    id: careFeeLetters.id, year: careFeeLetters.year, content: careFeeLetters.content, documentId: careFeeLetters.documentId,
    createdAt: careFeeLetters.createdAt, createdBy: users.username,
  }).from(careFeeLetters).leftJoin(users, eq(users.id, careFeeLetters.createdBy))
    .where(eq(careFeeLetters.childId, childId)).orderBy(desc(careFeeLetters.year), desc(careFeeLetters.id)).all()
  return rows.map(row => ({
    id: row.id, year: row.year, from: row.content.from, to: row.content.to, letterDate: row.content.letterDate,
    parentTotalCents: row.content.parentTotalCents, documentId: row.documentId, createdAt: row.createdAt, createdBy: row.createdBy ?? null,
  }))
}

/**
 * „Löschen“ of a letter in the dialog (children.manage, office; not on a restricted record but by the Träger): the letter
 * and its PDF copy in the documents. Returns the child's id (for the Zugriffsprotokoll).
 */
export function deleteCareFeeLetter(db: Db, viewer: ChildViewer, id: number, now: Date = new Date()): { childId: number; year: number } {
  const row = loadLetter(db, viewer, id, todayIso(now))
  const child = db.select().from(children).where(eq(children.id, row.childId)).get()!
  assertNotRestricted(child, viewer.permissions, 'child_restricted')
  db.transaction(tx => removeLetter(tx, row.childId, row))
  return { childId: row.childId, year: row.year }
}

/** A letter of a child the viewer may read (children.manage, office); another facility's or an unknown one 404 care_fee_letter_not_found. */
function loadLetter(db: Db, viewer: ChildViewer, id: number, today: IsoDate) {
  const row = db.select().from(careFeeLetters).where(eq(careFeeLetters.id, id)).get()
  if (!row) throw new ServiceError(404, 'care_fee_letter_not_found')
  try {
    letterChild(db, viewer, row.childId, today)
  }
  catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) throw new ServiceError(404, 'care_fee_letter_not_found')
    throw error
  }
  return row
}

/** A printed letter for its print page. */
export function getCareFeeLetter(db: Db, viewer: ChildViewer, id: number, now: Date = new Date()): CareFeeLetterDto {
  return letterDto(loadLetter(db, viewer, id, todayIso(now)))
}

const letterDto = (row: typeof careFeeLetters.$inferSelect): CareFeeLetterDto => ({
  id: row.id, childId: row.childId, year: row.year, content: row.content, layout: row.layout, texts: row.texts ?? null, createdAt: row.createdAt,
})

/** What the Zugriffsprotokoll says of a letter's print (also its later re-openings). */
export const careFeeLetterLogDetail = (year: number) => `Betreuungskosten-Bescheinigung ${year}`

/**
 * The facility's document type for the letters' copies, „Betreuungskosten“, created (confidential by default, neither
 * important nor required) when it has none of that name.
 */
function careFeeDocumentType(db: Db, facilityId: number): { id: number; confidential: boolean } {
  const existing = db.select({ id: documentTypes.id, name: documentTypes.name, confidential: documentTypes.confidentialDefault })
    .from(documentTypes).where(eq(documentTypes.facilityId, facilityId)).all()
    .find(type => type.name.localeCompare(CARE_FEE_DOCUMENT_TYPE, 'de', { sensitivity: 'accent' }) === 0)
  if (existing) return { id: existing.id, confidential: existing.confidential }
  const sortOrder = (db.select({ value: max(documentTypes.sortOrder) }).from(documentTypes)
    .where(eq(documentTypes.facilityId, facilityId)).get()?.value ?? -1) + 1
  const id = db.insert(documentTypes).values({ facilityId, name: CARE_FEE_DOCUMENT_TYPE, confidentialDefault: true, sortOrder })
    .returning({ id: documentTypes.id }).get().id
  return { id, confidential: true }
}

/**
 * Files the PDF of a printed letter in the child's documents: „Betreuungskosten ‹Jahr›“ of the type „Betreuungskosten“
 * (confidential as the type says), dated the letter's day, uploaded by the viewer now. Also for a child who has left:
 * the copy belongs to the record. A letter has one copy: made again (the same letter), it replaces the file of the
 * existing document instead of filing a second one. Returns the document's id.
 */
export function storeCareFeeLetterPdf(db: Db, viewer: ChildViewer, letterId: number, pdf: Buffer, now: Date = new Date()): number {
  const row = loadLetter(db, viewer, letterId, todayIso(now))
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ServiceError(500, 'pdf_page_failed')
  if (row.documentId !== null) {
    db.update(childDocuments).set({ size: pdf.length, data: pdf, uploadedBy: viewer.id, uploadedAt: now.toISOString() })
      .where(eq(childDocuments.id, row.documentId)).run()
    return row.documentId
  }
  const type = careFeeDocumentType(db, viewer.facilityId)
  return db.transaction((tx) => {
    const documentId = tx.insert(childDocuments).values({
      childId: row.childId, documentTypeId: type.id, title: careFeeDocumentTitle(row.year), documentDate: row.content.letterDate,
      confidential: type.confidential, mimeType: 'application/pdf', size: pdf.length, data: pdf, uploadedBy: viewer.id,
      uploadedAt: now.toISOString(), fillable: false,
    }).returning({ id: childDocuments.id }).get().id
    tx.update(careFeeLetters).set({ documentId }).where(eq(careFeeLetters.id, letterId)).run()
    return documentId
  })
}

/** The print page of a letter (rendered to the PDF copy). */
export const careFeeLetterPath = (id: number) => `/print/children/care-fees/${id}`
