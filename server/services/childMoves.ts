import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, max, or } from 'drizzle-orm'
import {
  CHILD_MOVE_BLOCKS, CHILD_MOVE_STAYS, dayRanges, fullSelection, selectionOfChoice, type ChildMoveBlock, type ChildMoveDto, type ChildMoveItem,
  type ChildMovePreviewDto, type ChildMoveProtocol, type ChildMoveSelection, type MovableItems, type PlannedMoveChoice,
} from '../../shared/domain/childMoves'
import { childStatus, recordStart } from '../../shared/domain/children'
import { addDays, todayIso } from '../../shared/domain/dates'
import { formCategoryRanks, formCategorySpot } from '../../shared/domain/formCategories'
import { can } from '../../shared/domain/permissions'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  careTypes, childAttendanceDays, childAttendanceStays, childConsentAnswers, childContacts, childDevelopmentDocs, childDocuments, childGroupChanges, childIfsgCases, childMoves,
  childNotes, childParentMeetings, children, documentTypes, employees, facilities, forms, formTemplates, groups, infoVisits,
} from '../db/schema'
import { DEFAULT_DOCUMENT_TYPES } from '../db/seed'
import type { ChildRow } from '../lib/childRecord'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { bankCount, copyBankDetails } from './childBank'
import { answersWithoutQuestion, copyAnswers } from './childConsents'
import { childFormPdfsForMove, copyChildFormPdfs } from './childFormPdfs'
import { copyChildForms, seesInfoForms } from './childForms'
import { recordStartGroup, registerLeaving, settleDue } from './childGroupChanges'
import { keepsMoveDay } from './moveDays'
import { copyNotes } from './childNotes'
import { readableChild } from './children'
import { schoolNameOf, schoolStaysOnMove } from './contacts'
import { assertFacility } from './facilities'
import { assertGroup, listGroups } from './groups'
import { deletePlannedMove } from './plannedMoveRows'
import { leavesAtNextRun } from './schoolChildren'
import { facilityCategories } from './templateCategories'

// „Kind in andere Einrichtung verschieben“ (docs/BETRIEB.md, Kinder): the Träger moves a child; the old record stays in
// the old facility with everything (left the day before the move), the new facility gets a new record with the master
// data, every contact ban and copies of what was ticked; one child_moves row links both and keeps the protocol.

const OTHER_DOCUMENT_TYPE = 'Sonstiges'
const sameName = (a: string, b: string) => a.localeCompare(b, 'de', { sensitivity: 'accent' }) === 0
/** „04.12.2026“, for the note in the old record. */
const germanDate = (iso: IsoDate) => iso.split('-').reverse().join('.')

export function facilityName(db: Db, id: number): string {
  return db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, id)).get()!.name
}

/**
 * The record and the target facility of a move; 404 child_not_found / facility_not_found. A record that was moved away
 * already and whose new record still exists is not moved again (409 child_already_moved): the child would have two
 * new records.
 */
export function moveSource(db: Db, childId: number, targetFacilityId: number): ChildRow {
  const row = db.select().from(children).where(eq(children.id, childId)).get()
  if (!row) throw new ServiceError(404, 'child_not_found')
  assertFacility(db, targetFacilityId)
  if (row.facilityId !== targetFacilityId && db.select({ id: childMoves.id }).from(childMoves)
    .where(and(eq(childMoves.fromChildId, childId), isNotNull(childMoves.toChildId))).get()) {
    throw new ServiceError(409, 'child_already_moved')
  }
  return row
}

/**
 * The document type each of the child's documents gets in the target facility: the like-named one, else „Sonstiges“
 * (`otherType`; created with the default flags by `otherType()` when the target lacks it).
 */
function documentTypesFor(db: Db, sourceFacilityId: number, targetFacilityId: number) {
  const typesOf = (facilityId: number) => db.select({ id: documentTypes.id, name: documentTypes.name })
    .from(documentTypes).where(eq(documentTypes.facilityId, facilityId)).all()
  const sourceNames = new Map(typesOf(sourceFacilityId).map(type => [type.id, type.name]))
  const targetTypes = typesOf(targetFacilityId)
  let other = targetTypes.find(type => sameName(type.name, OTHER_DOCUMENT_TYPE))?.id ?? null
  return {
    nameOf: (typeId: number) => sourceNames.get(typeId) ?? '',
    match: (typeId: number): number | null => {
      const name = sourceNames.get(typeId)
      return (name === undefined ? undefined : targetTypes.find(type => sameName(type.name, name)))?.id ?? null
    },
    otherType: (): number => {
      if (other === null) {
        const template = DEFAULT_DOCUMENT_TYPES.find(type => type.name === OTHER_DOCUMENT_TYPE)!
        const sortOrder = (db.select({ value: max(documentTypes.sortOrder) }).from(documentTypes)
          .where(eq(documentTypes.facilityId, targetFacilityId)).get()?.value ?? -1) + 1
        other = db.insert(documentTypes).values({ ...template, facilityId: targetFacilityId, sortOrder })
          .returning({ id: documentTypes.id }).get().id
      }
      return other
    },
  }
}

const HEALTH_FIELDS = [
  'measlesProof', 'measlesProofDate', 'infectionBriefingDate', 'allergies', 'healthNotes', 'pediatricianName', 'pediatricianPhone', 'healthInsurance',
  'medications',
] as const

function healthCount(row: ChildRow): number {
  return HEALTH_FIELDS.filter(field => row[field] !== null && row[field] !== '').length
}

const countWhere = (db: Db, table: typeof childAttendanceDays | typeof childDevelopmentDocs | typeof childIfsgCases | typeof infoVisits
  | typeof childNotes, childId: number) => db.select({ value: count() }).from(table).where(eq(table.childId, childId)).get()!.value

/** The child's § 34 IfSG cases still running: neither readmitted nor closed by the Leitung. */
const openIfsg = (childId: number) => and(eq(childIfsgCases.childId, childId), isNull(childIfsgCases.readmittedOn), eq(childIfsgCases.ended, false))

/** Whether the child was stamped „Kommt“ today and not „Geht“ yet (a stay without leaving time). */
function presentToday(db: Db, childId: number, today: IsoDate): boolean {
  return db.select({ id: childAttendanceStays.id }).from(childAttendanceStays)
    .innerJoin(childAttendanceDays, eq(childAttendanceDays.id, childAttendanceStays.dayId))
    .where(and(eq(childAttendanceDays.childId, childId), eq(childAttendanceDays.date, today), isNull(childAttendanceStays.left))).get() !== undefined
}

/** Everything of the record a move looks at, read once for the preview and the move alike. */
function gather(db: Db, row: ChildRow, targetFacilityId: number, today: IsoDate) {
  const types = documentTypesFor(db, row.facilityId, targetFacilityId)
  const documents = db.select({
    id: childDocuments.id, title: childDocuments.title, typeId: childDocuments.documentTypeId, date: childDocuments.documentDate,
    confidential: childDocuments.confidential,
  }).from(childDocuments).where(eq(childDocuments.childId, row.id)).orderBy(asc(childDocuments.id)).all()
  const documentList = documents.map(doc => ({
    id: doc.id, title: doc.title, typeName: types.nameOf(doc.typeId), date: doc.date, otherType: types.match(doc.typeId) === null,
    confidential: doc.confidential,
  }))
  const targetTemplates = db.select({ kind: formTemplates.kind, name: formTemplates.name }).from(formTemplates)
    .where(and(eq(formTemplates.facilityId, targetFacilityId), eq(formTemplates.archived, false))).all()
  const formRows = db.select({ id: forms.id, kind: forms.kind, title: forms.title, date: forms.formDate, categoryId: formTemplates.categoryId })
    .from(forms).leftJoin(formTemplates, eq(formTemplates.id, forms.templateId))
    .where(eq(forms.childId, row.id)).orderBy(asc(forms.id)).all()
  // The dialog groups the Bögen by where their template is filed in the old facility (the Träger sees every category).
  const categories = facilityCategories(db, row.facilityId)
  const categoryRank = formCategoryRanks(categories)
  const formList = formRows.filter(form => form.kind !== 'accident').map((form) => {
    const category = formCategorySpot(categories, form.categoryId).path
    return {
      id: form.id, title: form.title, date: form.date,
      noTemplate: !targetTemplates.some(template => template.kind === form.kind && sameName(template.name, form.title)),
      info: form.kind === 'info', category, categoryRank: categoryRank(category === null ? null : form.categoryId),
    }
  })
  const meetings = db.select({ id: childParentMeetings.id, date: childParentMeetings.date, kind: childParentMeetings.kind })
    .from(childParentMeetings).where(eq(childParentMeetings.childId, row.id)).orderBy(asc(childParentMeetings.date), asc(childParentMeetings.id)).all()
  const pdfs = childFormPdfsForMove(db, row.id)
  const movable: MovableItems = {
    documents: documents.map(doc => ({ id: doc.id, typeId: doc.typeId })),
    // As the dialog groups them: a Bogen without a category there has none here.
    forms: formRows.filter(form => form.kind !== 'accident')
      .map(form => ({ id: form.id, categoryId: formCategorySpot(categories, form.categoryId).path === null ? null : form.categoryId })),
    pdfIds: pdfs.map(pdf => pdf.id), meetingIds: meetings.map(meeting => meeting.id),
  }
  const ifsgOpen = db.select({ value: count() }).from(childIfsgCases).where(openIfsg(row.id)).get()!.value
  const contacts = db.select({ name: childContacts.name, contactBan: childContacts.contactBan }).from(childContacts)
    .where(eq(childContacts.childId, row.id)).orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all()
  const hidden = answersWithoutQuestion(db, row.id, targetFacilityId)
  const counts: Record<ChildMoveBlock, number> = {
    consents: db.select({ value: count() }).from(childConsentAnswers).where(eq(childConsentAnswers.childId, row.id)).get()!.value,
    notes: countWhere(db, childNotes, row.id),
    accidents: formRows.filter(form => form.kind === 'accident').length,
    health: healthCount(row),
    contacts: contacts.filter(contact => !contact.contactBan).length,
    bank: bankCount(db, row.id),
  }
  const blocks: ChildMovePreviewDto['blocks'] = CHILD_MOVE_BLOCKS.map(key => ({
    key, count: counts[key], hint: key === 'consents' && hidden > 0 ? 'hiddenQuestions' : null,
  }))
  // The closed IfSG cases stay behind; the open ones go along (see the move).
  const stays = CHILD_MOVE_STAYS.filter(kind => kind === 'groupHistory' || (kind === 'ifsg'
    ? countWhere(db, childIfsgCases, row.id) > ifsgOpen
    : countWhere(db, { attendance: childAttendanceDays, developmentDocs: childDevelopmentDocs, infoVisit: infoVisits }[kind as 'attendance'], row.id) > 0))
  // The protocol names the confidential notes on a line of their own (only readers of them see it).
  const confidentialNotes = db.select({ value: count() }).from(childNotes)
    .where(and(eq(childNotes.childId, row.id), eq(childNotes.confidential, true))).get()!.value
  const absences = db.select({ date: childAttendanceDays.date }).from(childAttendanceDays)
    .where(and(eq(childAttendanceDays.childId, row.id), isNotNull(childAttendanceDays.absence), gt(childAttendanceDays.date, today)))
    .orderBy(asc(childAttendanceDays.date)).all().map(day => day.date)
  return {
    types, movable, absences, documents: documentList, forms: formList, pdfs, accidentIds: formRows.filter(form => form.kind === 'accident').map(form => form.id),
    confidentialNotes,
    meetings, blocks, contactBans: contacts.filter(contact => contact.contactBan).map(contact => ({ name: contact.name })),
    ifsgOpen, presentToday: presentToday(db, row.id, today), cleared: clearedOf(db, row, targetFacilityId, today), stays,
  }
}

/**
 * What the move clears: the group, care type and Bezugserzieher of the old facility, a planned group change from the
 * move day on (one due before it is applied to the old record first, see the move), a school that stays behind.
 */
function clearedOf(db: Db, row: ChildRow, targetFacilityId: number, today: IsoDate): ChildMoveItem[] {
  const items: ChildMoveItem[] = []
  const nameIn = (table: typeof groups | typeof careTypes | typeof employees, id: number | null) => (id === null ? null
    : db.select({ name: table.name }).from(table).where(eq(table.id, id)).get()?.name ?? null)
  const group = nameIn(groups, row.groupId)
  if (group !== null) items.push({ kind: 'group', label: group })
  const careType = nameIn(careTypes, row.careTypeId)
  if (careType !== null) items.push({ kind: 'careType', label: careType })
  const keyEducator = nameIn(employees, row.keyEducatorId)
  if (keyEducator !== null) items.push({ kind: 'keyEducator', label: keyEducator })
  const planned = db.select({ date: childGroupChanges.fromDate, groupId: childGroupChanges.groupId }).from(childGroupChanges)
    .where(and(eq(childGroupChanges.childId, row.id), isNull(childGroupChanges.appliedAt), isNotNull(childGroupChanges.fromDate),
      gte(childGroupChanges.fromDate, today)))
    .orderBy(asc(childGroupChanges.fromDate)).all()
  for (const change of planned) items.push({ kind: 'plannedGroupChange', date: change.date, label: nameIn(groups, change.groupId) ?? '' })
  if (row.futureSchoolContactId !== null && !schoolStaysOnMove(db, row.id, targetFacilityId)) {
    items.push({ kind: 'futureSchool', label: schoolNameOf(db, row.futureSchoolContactId) ?? '' })
  }
  return items
}

/**
 * The preview of the move dialog (Träger): the documents, Bögen, PDF observations and parent meetings to tick one by
 * one with their hints, the blocks with their size, the contact bans that always go along, what is cleared and what
 * stays behind anyway.
 */
export function childMovePreview(db: Db, childId: number, targetFacilityId: number, now: Date = new Date()): ChildMovePreviewDto {
  const row = moveSource(db, childId, targetFacilityId)
  if (row.facilityId === targetFacilityId) throw new ServiceError(400, 'same_facility')
  const { types: _, movable: __, accidentIds: ___, ...preview } = gather(db, row, targetFacilityId, todayIso(now))
  const groupsThere = listGroups(db, targetFacilityId).filter(group => !group.forSchoolChildren).map(({ id, name }) => ({ id, name }))
  return { targetName: facilityName(db, targetFacilityId), groups: groupsThere, ...preview }
}

/** What of the record can be ticked now, by category: what a planned move's choice is made of and read against. */
export function movableItemsOf(db: Db, row: ChildRow, targetFacilityId: number, today: IsoDate): MovableItems {
  return gather(db, row, targetFacilityId, today).movable
}

/**
 * The group chosen for the new record: one of the target facility (404 group_not_found) that is not for school children
 * (400 move_school_group): such a group needs a further care contract, which is confirmed there after the move.
 */
export function assertMoveGroup(db: Db, targetFacilityId: number, groupId: number | null): void {
  if (groupId === null) return
  assertGroup(db, targetFacilityId, groupId)
  if (listGroups(db, targetFacilityId).find(group => group.id === groupId)?.forSchoolChildren) throw new ServiceError(400, 'move_school_group')
}

/** Who moves: the account (null in tests and scripts) and the name kept with the protocol. */
export interface MoveActor { id: number | null; name: string }

/** The account as the protocol keeps it: the linked employee's name, else the username (stays when the account goes). */
export function moveActorOf(db: Db, user: Pick<SessionUser, 'id' | 'username' | 'employeeId'>): MoveActor {
  const employee = user.employeeId === null ? undefined
    : db.select({ name: employees.name }).from(employees).where(eq(employees.id, user.employeeId)).get()
  return { id: user.id, name: employee?.name ?? user.username }
}

/**
 * The Träger moves a child to another facility (one transaction; returns the new record's id, or the record's own id
 * when it is in that facility already, which changes nothing).
 *
 * The new record gets the master data (the school start and a „künftige Schule“ of the Träger that applies to the new
 * facility included), every contact ban (child protection: never optional) and copies of what `selection` ticks (left
 * out = everything, the Bankdaten included): each chosen document with its own copy of the file, under the like-named document type there or
 * „Sonstiges“ (created with the default flags when missing); the chosen Bögen, PDF observations (each with its own copy
 * of the file) and parent meetings; and as blocks the consent answers (`copyAnswers`), the notes (`copyNotes`), the accident reports with their attachments, the health
 * fields and the contacts. It has no care type or Bezugserzieher, starts its group history in the group chosen for it
 * (`groupId`, see `assertMoveGroup`), else without group, and counts from the move day (`facilitySince`). It keeps a leaving day of the old record only from its own start on (the
 * move day, or a later entry day): an earlier one would archive it at once, so it starts without. Open § 34 IfSG cases (readmission pending) always go along, like the
 * contact bans: the new facility blocks „Kommt“ until the readmission; the copies name the old facility (`movedFrom`) and
 * bring no health-office reminder (that facility's duty). Copied accident reports name it too and stay out of the new
 * facility's overview. Attendance, group history, development docs, closed IfSG cases and the info visit stay with the
 * old record. A child stamped „Kommt“ today and not „Geht“ yet is not moved (409 child_present_today): „Geht“ first.
 *
 * The old record stays in the old facility with all its data and is marked as left the day before the move (an earlier
 * leaving day stays), so the occupancy never counts the child twice – also when that is before its entry day (a child
 * moved before it started: archived at once, never planned in both facilities, or a record moved in today and moved on
 * again today to correct a wrong move: its stay is empty, `neverStarted`, counted nowhere and shown without a leaving day
 * as „vor Beginn verschoben“ / „am selben Tag weiter verschoben“); a Vormerkung becomes a left contract record. Its
 * note gets „In ‹neue Einrichtung› gewechselt am …“. From then on it is a child who left: in the archive, deleted after
 * the retention period.
 *
 * A child is not moved into a facility that deregisters school children automatically when the next run there would
 * deregister the new record at once (409 school_start_reached, nothing is created or changed; `details.archived` for a
 * child that left already, whose school start cannot be changed any more).
 *
 * A planned move of the child is gone with any move. The daily run applies a planned one with `choice` (read against the
 * record as it is now) and `today`, the run's one day.
 */
export function moveChildToFacility(
  db: Db, childId: number, targetFacilityId: number, now: Date = new Date(),
  options: { selection?: ChildMoveSelection; choice?: PlannedMoveChoice; movedBy?: MoveActor; groupId?: number | null; today?: IsoDate } = {},
): number {
  const row = moveSource(db, childId, targetFacilityId)
  if (row.facilityId === targetFacilityId) return childId
  const today = options.today ?? todayIso(now)
  const groupId = options.groupId ?? null
  assertMoveGroup(db, targetFacilityId, groupId)
  const movedBy = options.movedBy ?? { id: null, name: '' }
  const yesterday = addDays(today, -1)
  // „Geht“ belongs to the old facility's day; afterwards the old record has left and is off today's list there.
  if (presentToday(db, childId, today)) throw new ServiceError(409, 'child_present_today')
  return db.transaction((tx) => {
    // A change due up to the leaving day that the daily run has not applied yet belongs to the old record: applied first,
    // so the protocol clears the group the old record really ends in (later ones are deleted with the leaving below).
    settleDue(tx, childId, yesterday, now)
    // Today stays the old facility's in the attendance when the child has an entry here today or came in by such a
    // move today; decided now and stored, so later changes (deleting the old record) do not move the day.
    const keepsDay = keepsMoveDay(tx, childId, today)
    const source = tx.select().from(children).where(eq(children.id, childId)).get()!
    const found = gather(tx, source, targetFacilityId, today)
    const selection = options.choice ? selectionOfChoice(found.movable, options.choice) : options.selection ?? fullSelection(found)
    const ticked = {
      documents: new Set(selection.documentIds), forms: new Set(selection.formIds), meetings: new Set(selection.meetingIds),
      pdfs: new Set(selection.pdfIds ?? []), blocks: new Set(selection.blocks),
    }
    const takes = (block: ChildMoveBlock) => ticked.blocks.has(block)
    const keepsSchool = source.futureSchoolContactId !== null && schoolStaysOnMove(tx, childId, targetFacilityId)
    const at = now.toISOString()
    // A leaving day from the new record's start on (a child moving now and leaving in summer) goes along; an earlier one
    // (e.g. a child that had left already) would archive the new record at once, so it starts without one.
    const start = recordStart({ entryDate: source.entryDate, facilitySince: today }) ?? today
    const newLeftOn = source.leftOn !== null && source.leftOn >= start ? source.leftOn : null

    const newId = tx.insert(children).values({
      facilityId: targetFacilityId, facilitySince: today, groupId,
      lastName: source.lastName, firstName: source.firstName, birthDate: source.birthDate, gender: source.gender, address: source.address,
      birthPlace: source.birthPlace, nationality: source.nationality, secondNationality: source.secondNationality,
      denomination: source.denomination, originCountry: source.originCountry, livesWith: source.livesWith, registeredOn: source.registeredOn,
      careRequest: source.careRequest, familyLanguage: source.familyLanguage, secondFamilyLanguage: source.secondFamilyLanguage,
      cityDistrict: source.cityDistrict,
      parentsStatus: source.parentsStatus, siblingsTotal: source.siblingsTotal, siblingsHere: source.siblingsHere,
      parentFromAbroad: source.parentFromAbroad, familyNote: source.familyNote,
      familyUpdatedAt: source.familyUpdatedAt, familyUpdatedBy: source.familyUpdatedBy,
      entryDate: source.entryDate, plannedEntryDate: source.plannedEntryDate, admissionStatus: source.admissionStatus,
      waitlistedOn: source.waitlistedOn, infoMeetingDate: source.infoMeetingDate, schoolStartDate: source.schoolStartDate,
      primarySchool: source.primarySchool, schoolDistrict: source.schoolDistrict, note: source.note, leftOn: newLeftOn,
      futureSchoolContactId: keepsSchool ? source.futureSchoolContactId : null,
      masterUpdatedAt: source.masterUpdatedAt, masterUpdatedBy: source.masterUpdatedBy,
      ...(takes('health') && {
        ...Object.fromEntries(HEALTH_FIELDS.map(field => [field, source[field]])),
        healthUpdatedAt: source.healthUpdatedAt, healthUpdatedBy: source.healthUpdatedBy,
      }),
      ...(takes('contacts') && { contactsUpdatedAt: source.contactsUpdatedAt, contactsUpdatedBy: source.contactsUpdatedBy }),
      ...(takes('consents') && { consentsUpdatedAt: source.consentsUpdatedAt, consentsUpdatedBy: source.consentsUpdatedBy }),
      createdAt: at,
    }).returning({ id: children.id }).get().id
    recordStartGroup(tx, newId, groupId, movedBy.id, now)

    // Contacts: every contact ban always, the others with their block.
    for (const { id: _, ...contact } of tx.select().from(childContacts).where(eq(childContacts.childId, childId))
      .orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all()) {
      if (contact.contactBan || takes('contacts')) tx.insert(childContacts).values({ ...contact, childId: newId }).run()
    }
    if (takes('bank')) copyBankDetails(tx, childId, newId)
    // Documents: a new row with its own copy of the file.
    const documentIds = found.documents.filter(doc => ticked.documents.has(doc.id)).map(doc => doc.id)
    if (documentIds.length > 0) {
      for (const { id: _, ...doc } of tx.select().from(childDocuments).where(inArray(childDocuments.id, documentIds)).orderBy(asc(childDocuments.id)).all()) {
        tx.insert(childDocuments).values({
          ...doc, childId: newId, data: Buffer.from(doc.data), documentTypeId: found.types.match(doc.documentTypeId) ?? found.types.otherType(),
        }).run()
      }
    }
    // Parent meetings, then the forms (a form keeps the link to its meeting when that is copied too).
    const meetingMap = new Map<number, number>()
    const meetingIds = found.meetings.filter(meeting => ticked.meetings.has(meeting.id)).map(meeting => meeting.id)
    if (meetingIds.length > 0) {
      for (const { id, ...meeting } of tx.select().from(childParentMeetings).where(inArray(childParentMeetings.id, meetingIds)).orderBy(asc(childParentMeetings.id)).all()) {
        meetingMap.set(id, tx.insert(childParentMeetings).values({ ...meeting, childId: newId, createdByEmployeeId: null })
          .returning({ id: childParentMeetings.id }).get().id)
      }
    }
    const formIds = [
      ...found.forms.filter(form => ticked.forms.has(form.id)).map(form => form.id),
      ...(takes('accidents') ? found.accidentIds : []),
    ]
    const sourceName = facilityName(tx, source.facilityId)
    copyChildForms(tx, formIds, newId, targetFacilityId, meetingMap, sourceName)
    // The PDF observations like the Bögen, each with its own copy of the file.
    copyChildFormPdfs(tx, found.pdfs.filter(pdf => ticked.pdfs.has(pdf.id)).map(pdf => pdf.id), childId, newId, targetFacilityId, meetingMap)
    if (takes('notes')) copyNotes(tx, childId, newId)
    if (takes('consents')) copyAnswers(tx, childId, newId, targetFacilityId)
    // Open § 34 IfSG cases always go along (child protection): the new facility blocks „Kommt“ until the readmission. The
    // health office is the old facility's duty, so the copy brings no reminder there (`movedFrom`, ifsg.ts notifyDue).
    for (const { id: _, ...ifsgCase } of tx.select().from(childIfsgCases).where(openIfsg(childId)).orderBy(asc(childIfsgCases.id)).all()) {
      tx.insert(childIfsgCases).values({
        ...ifsgCase, childId: newId, facilityId: targetFacilityId, createdByUserId: null, readmissionAttachmentId: null, movedFrom: sourceName,
      }).run()
    }

    // The old record: left the day before the move (an earlier leaving day stays), with a visible note.
    const leftOn = source.leftOn !== null && source.leftOn < yesterday ? source.leftOn : yesterday
    const targetName = facilityName(tx, targetFacilityId)
    const moveNote = `In „${targetName}“ gewechselt am ${germanDate(today)}.`
    tx.update(children).set({
      // A Vormerkung cannot have left (the purge keys on the leaving day): the record that stays is a left contract record.
      admissionStatus: 'contract',
      note: source.note === '' ? moveNote : `${source.note}\n${moveNote}`,
    }).where(eq(children.id, childId)).run()
    registerLeaving(tx, childId, leftOn)
    deletePlannedMove(tx, childId)

    // Judged on the new record as it is there now; refusing rolls the whole move back.
    // An archived source cannot get a new school start (its record is read-only): the refusal says so (`details.archived`).
    if (leavesAtNextRun(tx, targetFacilityId, newId, today)) {
      throw new ServiceError(409, 'school_start_reached', childStatus(source, today) === 'archived' ? { archived: true } : undefined)
    }

    const protocol = protocolOf(found, ticked, takes, found.cleared, groupId !== null)
    tx.insert(childMoves).values({
      fromChildId: childId, toChildId: newId, fromFacilityId: source.facilityId, toFacilityId: targetFacilityId,
      fromFacilityName: sourceName, toFacilityName: targetName, date: today,
      movedByUserId: movedBy.id, movedByName: movedBy.name, childName: `${source.firstName} ${source.lastName}`,
      birthDate: source.birthDate, protocol: JSON.stringify(protocol), createdAt: at, arrivesNextDay: keepsDay,
    }).run()
    return newId
  })
}

function protocolOf(
  found: ReturnType<typeof gather>,
  ticked: { documents: Set<number>; forms: Set<number>; meetings: Set<number>; pdfs: Set<number> },
  takes: (block: ChildMoveBlock) => boolean,
  cleared: ChildMoveItem[],
  hasGroup: boolean,
): ChildMoveProtocol {
  const taken: ChildMoveItem[] = [{ kind: 'master' }, ...found.contactBans.map(ban => ({ kind: 'contactBan' as const, label: ban.name }))]
  // Open IfSG cases by their number only: the disease is health data the protocol's readers may not see.
  if (found.ifsgOpen > 0) taken.push({ kind: 'ifsgOpen', count: found.ifsgOpen })
  const notTaken: ChildMoveItem[] = []
  const put = (isTaken: boolean, item: ChildMoveItem) => {
    if (isTaken) taken.push(item)
    else notTaken.push({ ...item, hint: 'deselected' })
  }
  const confidential = { restricted: 'confidential' as const }
  for (const doc of found.documents) {
    put(ticked.documents.has(doc.id), {
      kind: 'document', label: doc.title || doc.typeName, date: doc.date, ...(doc.otherType && { hint: 'otherType' as const }),
      ...(doc.confidential && confidential),
    })
  }
  for (const meeting of found.meetings) put(ticked.meetings.has(meeting.id), { kind: 'meeting', label: meeting.kind, date: meeting.date })
  for (const form of found.forms) {
    put(ticked.forms.has(form.id), {
      kind: 'form', label: form.title, date: form.date, ...(form.noTemplate && { hint: 'noTemplate' as const }),
      ...(form.info && { restricted: 'infoForm' as const }),
    })
  }
  for (const pdf of found.pdfs) put(ticked.pdfs.has(pdf.id), { kind: 'formPdf', label: pdf.title, date: pdf.date })
  for (const block of found.blocks) {
    // The notes go as a block; the confidential ones are counted apart, so a reader without „Vertrauliches öffnen“ learns
    // nothing of them (`childMovesOf` leaves that line out).
    if (block.key === 'notes') {
      const open = block.count - found.confidentialNotes
      if (open > 0) put(takes('notes'), { kind: 'notes', count: open })
      if (found.confidentialNotes > 0) put(takes('notes'), { kind: 'notes', count: found.confidentialNotes, restricted: 'confidentialNotes' })
      continue
    }
    if (block.count > 0) {
      put(takes(block.key), {
        kind: block.key, count: block.count, ...(block.hint && { hint: block.hint }), ...(block.key === 'bank' && { restricted: 'bank' as const }),
      })
    }
  }
  for (const kind of found.stays) notTaken.push({ kind, hint: 'staysOld' })
  // Care type and Bezugserzieher only when the old record had one (it was cleared); a new record without group needs one.
  const todo: ChildMoveItem[] = hasGroup ? [] : [{ kind: 'chooseGroup' }]
  if (cleared.some(item => item.kind === 'careType')) todo.push({ kind: 'chooseCareType' })
  if (cleared.some(item => item.kind === 'keyEducator')) todo.push({ kind: 'chooseKeyEducator' })
  if (found.ifsgOpen > 0) todo.push({ kind: 'checkIfsg' })
  // Absences entered for the days after the move stay in the old record: only the days, never the reason.
  if (found.absences.length > 0) todo.push({ kind: 'enterAbsences', ranges: dayRanges(found.absences) })
  for (const doc of found.documents) {
    if (doc.otherType && ticked.documents.has(doc.id)) {
      todo.push({ kind: 'checkDocumentType', label: doc.title || doc.typeName, ...(doc.confidential && confidential) })
    }
  }
  if (takes('consents') && found.blocks.some(block => block.key === 'consents' && block.hint === 'hiddenQuestions')) todo.push({ kind: 'checkConsents' })
  if (cleared.some(item => item.kind === 'futureSchool')) todo.push({ kind: 'chooseFutureSchool' })
  return { taken, notTaken, cleared, todo }
}

/**
 * The moves of a record („Verschiebe-Protokoll“), oldest first: `out` where it is the old record, `in` where it is the
 * new one. Only for who may see the record (as the record itself: an archived one only with children.manage, never
 * one of another facility; 404 child_not_found). Never at the tablet (the route refuses it; 403 forbidden here too).
 * A label the record would blank for the viewer is left out here as well: a confidential document's title without
 * children.confidential (as the document list), a Bogen of an info visit without the right to see those (as the forms
 * list); the line of the confidential notes is left out entirely without children.confidential (as the notes).
 */
export function childMovesOf(db: Db, viewer: ChildViewer, childId: number, today: IsoDate): ChildMoveDto[] {
  if (viewer.onTablet) throw new ServiceError(403, 'forbidden')
  readableChild(db, viewer, childId, today)
  const seesConfidential = can(viewer.permissions, 'children.confidential')
  const seesInfo = seesInfoForms(viewer)
  const shown = (items: ChildMoveItem[]): ChildMoveItem[] => items.flatMap((item) => {
    if (item.restricted === 'confidentialNotes') return seesConfidential ? [item] : []
    if (item.restricted === 'bank') return can(viewer.permissions, 'children.bank') ? [item] : []
    if (item.restricted === 'confidential' ? seesConfidential : item.restricted === 'infoForm' ? seesInfo : true) return [item]
    const { label: _, ...rest } = item
    return [rest]
  })
  return db.select().from(childMoves).where(or(eq(childMoves.fromChildId, childId), eq(childMoves.toChildId, childId)))
    .orderBy(asc(childMoves.date), asc(childMoves.id)).all()
    .map((row) => {
      const stored = JSON.parse(row.protocol) as ChildMoveProtocol
      return {
        id: row.id, direction: row.fromChildId === childId ? 'out' : 'in', date: row.date,
        fromFacilityName: row.fromFacilityName, toFacilityName: row.toFacilityName, movedByName: row.movedByName,
        childName: row.childName, birthDate: row.birthDate,
        protocol: {
          taken: shown(stored.taken), notTaken: shown(stored.notTaken), cleared: shown(stored.cleared), todo: shown(stored.todo),
        },
      }
    })
}
