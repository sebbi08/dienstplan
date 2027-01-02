import { and, asc, eq, gte, inArray, isNull, or } from 'drizzle-orm'
import { firstCallNumber } from '../../shared/domain/callOrder'
import {
  CHILD_GENDERS, ageOn, childPurgeDate, childStatus, hiddenFromViewer, nextBirthday, neverStarted, normalizedLanguages, normalizedNationalities,
  purgeDate, recordStart,
} from '../../shared/domain/children'
import { isValidIsoDate, todayIso } from '../../shared/domain/dates'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import { computedSchoolStart, type SchoolCutoff } from '../../shared/domain/schoolStart'
import type { IsoDate } from '../../shared/domain/types'
import type {
  ArchivedChildDto, BirthdayDto, ChildHealthInput, ChildHealthSaveInput, ChildListItemDto, ChildMasterInput, ChildMasterUpdateInput, ChildRecordDto,
  ChildrenOverviewDto, ConsentAnswerInput, GroupAccess, OpenChildDto, OverviewContactDto, PlannedChildDto, PlannedChildrenDto,
  ReviewSection, SectionStamp,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { restrictionOf } from '../../shared/domain/restriction'
import { mayChangeRestricted } from '../lib/restriction'
import { careTypes, childAttendanceDays, childContacts, childMoves, children, employees, users } from '../db/schema'
import {
  assertGroupRight, clearedReviews, loadChild, loadEditableChild, openReviews, REVIEW_COLUMN, REVIEW_STAMP_SECTION, seesGroup,
  sectionStamp, type ChildRow,
} from '../lib/childRecord'
import { groupRightOf, seesRestrictedMaster, type ChildActor, type ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { getChildRetentionYears } from './appSettings'
import { assertCareType } from './careTypes'
import { accidentHoldOf, childAccidentDays, childRecordPurgeDate } from './childAccidentRetention'
import { answerParentsOf, answersOf, answersSinceOf, consentHistoryOf, consentQuestionsOf, recordQuestions, saveAnswers } from './childConsents'
import { listContacts } from './childContacts'
import { familyOf } from './childFamily'
import { listOverviewSheets } from './childOverviewSheets'
import { checkedFutureSchool, contactForFacility, schoolNameOf, schoolNames, withProviderSchools } from './contacts'
import { listDocuments } from './childDocuments'
import { overviewFormsOf } from './childForms'
import {
  changeGroupDirectly, dropPlannedChanges, pendingGroupChange, recordStartGroup, registerLeaving, settleDue,
} from './childGroupChanges'
import { defaultNoteEducator, mayWriteNotes, notesOf } from './childNotes'
import { staleDocumentReview, staleDocumentTypes } from './documentReview'
import { childOrder } from './childSort'
import { entriesOn } from './moveDays'
import { assertGroup, listGroups } from './groups'
import { meetingsOf, overviewMeetingsOf } from './parentMeetings'
import { hasPlannedMoveAtTablet, plannedMoveOf } from './plannedMoves'
import { developmentDocOf } from './reminders'
import { endPlannedMove, plannedMoveTargets } from './plannedMoveRows'
import { guardAgainstLeaving, leavesAtNextRun, schoolCutoffOf } from './schoolChildren'
import { schoolDistrictMatcher } from './schoolDistricts'

/** By last name, then first name, in German order. */
export const byName = (a: { lastName: string; firstName: string }, b: { lastName: string; firstName: string }) =>
  a.lastName.localeCompare(b.lastName, 'de') || a.firstName.localeCompare(b.firstName, 'de')

/** The facility's employees who can be a Bezugserzieher: they have not left (leaving today or later still counts). */
function staffOf(db: Db, facilityId: number, today: IsoDate): { id: number; name: string }[] {
  return db.select({ id: employees.id, name: employees.name }).from(employees)
    .where(and(eq(employees.facilityId, facilityId), or(isNull(employees.leftOn), gte(employees.leftOn, today))))
    .orderBy(asc(employees.sortOrder), asc(employees.name)).all()
}

/** Id and name of the facility's staff who can be chosen as Bezugserzieher, in the order of the employee list. */
export function listChildStaff(db: Db, facilityId: number, today: IsoDate): { id: number; name: string }[] {
  return staffOf(db, facilityId, today)
}

/** The order of the child list and the overview: the groups' order (no group last), then the facility's sort setting. */
function listOrder(db: Db, facilityId: number): (a: ChildRow, b: ChildRow) => number {
  const groupRank = new Map(listGroups(db, facilityId).map((group, index) => [group.id, index]))
  const rank = (row: ChildRow) => (row.groupId === null ? Infinity : groupRank.get(row.groupId) ?? Infinity)
  const inGroup = childOrder(db, facilityId)
  return (a, b) => rank(a) - rank(b) || inGroup(a, b)
}

/**
 * Active children grouped in the groups' order (no group last), then oldest first; only those whose group the viewer's
 * group access (`groups`, null = every group) lets them see.
 */
export function listChildren(
  db: Db, facilityId: number, status: 'active', today: IsoDate, groups: GroupAccess | null,
): ChildListItemDto[] {
  const rows = db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === status && seesGroup(groups, row.groupId))
  const ids = rows.map(row => row.id)
  const bans = ids.length === 0 ? [] : db.select().from(childContacts)
    .where(inArray(childContacts.childId, ids)).orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all()
    .filter(contact => contact.contactBan)
  const careTypeNames = new Map(db.select({ id: careTypes.id, name: careTypes.name }).from(careTypes)
    .where(eq(careTypes.facilityId, facilityId)).all().map(row => [row.id, row.name]))
  const staff = new Map(staffOf(db, facilityId, today).map(person => [person.id, person.name]))
  rows.sort(listOrder(db, facilityId))
  return rows.map(row => ({
    id: row.id,
    lastName: row.lastName,
    firstName: row.firstName,
    birthDate: row.birthDate,
    age: ageOn(row.birthDate, today),
    groupId: row.groupId,
    careTypeName: row.careTypeId === null ? null : careTypeNames.get(row.careTypeId) ?? null,
    keyEducatorId: row.keyEducatorId !== null && staff.has(row.keyEducatorId) ? row.keyEducatorId : null,
    keyEducatorName: row.keyEducatorId === null ? null : staff.get(row.keyEducatorId) ?? null,
    entryDate: row.entryDate,
    plannedEntryDate: row.plannedEntryDate,
    hasAllergies: row.allergies.trim() !== '',
    hasHealthNotes: row.healthNotes.trim() !== '',
    hasMedications: row.medications.trim() !== '',
    contactBans: bans.filter(contact => contact.childId === row.id).map(contact => ({ name: contact.name, note: contact.contactBanNote })),
  }))
}

/** Date comparison with undated rows last. */
const nullsLast = (a: string | null, b: string | null) => (a ?? '9999-99-99').localeCompare(b ?? '9999-99-99')

/**
 * The facility's planned children: the waitlist (Vormerkungen) by waitlist date and name, and the contract children
 * who have not started yet by their start (entry date, else planned entry date) and name; undated ones come last.
 * The part the facility's tablet switches hide from the viewer is empty, and children of groups the viewer does not
 * see (by their promised or wished-for group) are left out.
 */
export function listPlanned(db: Db, viewer: ChildViewer, today: IsoDate): PlannedChildrenDto {
  const { facilityId } = viewer
  const rows = db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === 'planned' && !hiddenFromViewer(row, viewer.visibility, today)
      && seesGroup(viewer.groups, row.groupId))
  const ids = rows.map(row => row.id)
  const contacts = ids.length === 0 ? [] : db.select().from(childContacts).where(inArray(childContacts.childId, ids))
    .orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all()
  const careTypeNames = new Map(db.select({ id: careTypes.id, name: careTypes.name }).from(careTypes)
    .where(eq(careTypes.facilityId, facilityId)).all().map(row => [row.id, row.name]))
  const toDto = (row: ChildRow): PlannedChildDto => ({
    id: row.id,
    lastName: row.lastName,
    firstName: row.firstName,
    birthDate: row.birthDate,
    plannedStart: row.entryDate ?? row.plannedEntryDate,
    groupId: row.groupId,
    careTypeName: row.careTypeId === null ? null : careTypeNames.get(row.careTypeId) ?? null,
    // Never the number of somebody with a contact ban.
    phone: firstCallNumber(contacts.filter(contact => contact.childId === row.id)),
    note: row.note,
    waitlistedOn: row.admissionStatus === 'waitlist' ? row.waitlistedOn : null,
  })
  return {
    waitlist: rows.filter(row => row.admissionStatus === 'waitlist').map(toDto)
      .sort((a, b) => nullsLast(a.waitlistedOn, b.waitlistedOn) || byName(a, b)),
    contracted: rows.filter(row => row.admissionStatus === 'contract').map(toDto)
      .sort((a, b) => nullsLast(a.plannedStart, b.plannedStart) || byName(a, b)),
  }
}

type RestrictedMaster = Pick<ChildRow, 'birthPlace' | 'nationality' | 'secondNationality' | 'denomination' | 'originCountry' | 'livesWith'
  | 'registeredOn' | 'careRequest'>
const NO_RESTRICTED: RestrictedMaster = {
  birthPlace: '', nationality: '', secondNationality: '', denomination: '', originCountry: '', livesWith: '', registeredOn: null, careRequest: '',
}
const RESTRICTED_KEYS = Object.keys(NO_RESTRICTED) as (keyof RestrictedMaster)[]
const restrictedOf = (row: RestrictedMaster) => Object.fromEntries(RESTRICTED_KEYS.map(key => [key, row[key]])) as unknown as RestrictedMaster

/**
 * The master data as the viewer may see it (Geburtsort, Staatsangehörigkeit … `RESTRICTED_KEYS` only with
 * `seesRestrictedMaster`, else without these keys); keyEducatorId is the effective one (null when the person left or is no
 * longer in the facility).
 */
function masterOf(row: ChildRow, keyEducatorId: number | null, viewer: ChildViewer): ChildMasterInput {
  return {
    lastName: row.lastName, firstName: row.firstName, birthDate: row.birthDate, gender: row.gender, address: row.address,
    ...(seesRestrictedMaster(viewer) && restrictedOf(row)), familyLanguage: row.familyLanguage,
    secondFamilyLanguage: row.secondFamilyLanguage, cityDistrict: row.cityDistrict,
    groupId: row.groupId, careTypeId: row.careTypeId, entryDate: row.entryDate, plannedEntryDate: row.plannedEntryDate,
    admissionStatus: row.admissionStatus, waitlistedOn: row.waitlistedOn, infoMeetingDate: row.infoMeetingDate, schoolStartDate: row.schoolStartDate, primarySchool: row.primarySchool,
    schoolDistrict: row.schoolDistrict, keyEducatorId, note: row.note, futureSchoolContactId: row.futureSchoolContactId,
  }
}

function healthOf(row: ChildRow): ChildHealthInput {
  return {
    measlesProof: row.measlesProof, measlesProofDate: row.measlesProofDate,
    infectionBriefingDate: row.infectionBriefingDate, allergies: row.allergies, healthNotes: row.healthNotes,
    pediatricianName: row.pediatricianName, pediatricianPhone: row.pediatricianPhone, healthInsurance: row.healthInsurance,
    medications: row.medications,
  }
}

/**
 * The record of the viewer's facility as the viewer may read it: an archived child only with children.manage, never a
 * child the tablet hides from the viewer or of a group the viewer does not see (404 child_not_found).
 */
export function readableChild(db: Db, viewer: ChildViewer, id: number, today: IsoDate): ChildRow {
  return assertReadable(loadChild(db, viewer.facilityId, id), viewer, today)
}

/** The rule of readableChild for a record of the viewer's facility already read (lists of many children). */
export function assertReadable(row: ChildRow, viewer: ChildViewer, today: IsoDate): ChildRow {
  if (childStatus(row, today) === 'archived' && !can(viewer.permissions, 'children.manage')) throw new ServiceError(404, 'child_not_found')
  if (hiddenFromViewer(row, viewer.visibility, today)) throw new ServiceError(404, 'child_not_found')
  assertGroupRight(viewer, row.groupId, 'read')
  return row
}

/**
 * The whole record; an archived child is only visible to Träger and Leitung, a child the tablet hides from the viewer
 * or whose group the viewer does not see not at all (others: 404 child_not_found). A child of a group the viewer may
 * only read cannot be edited, whatever the viewer's other rights. Whether a parent meeting is still planned is judged
 * at `now`; its confidential note only goes to Leitung and Träger.
 */
export function getChild(
  db: Db, viewer: ChildViewer, id: number, today: IsoDate, now: Date = new Date(),
): ChildRecordDto {
  const row = readableChild(db, viewer, id, today)
  const status = childStatus(row, today)
  const stampUsers = [row.masterUpdatedBy, row.familyUpdatedBy, row.contactsUpdatedBy, row.healthUpdatedBy, row.consentsUpdatedBy]
    .filter((userId): userId is number => userId !== null)
  const usernames = new Map(stampUsers.length === 0 ? [] : db.select({ id: users.id, username: users.username }).from(users)
    .where(inArray(users.id, stampUsers)).all().map(user => [user.id, user.username]))
  const stampOf = (updatedAt: string | null, updatedBy: number | null): SectionStamp =>
    ({ updatedAt, updatedBy: updatedBy === null ? null : usernames.get(updatedBy) ?? null })
  const keyEducatorName = row.keyEducatorId === null ? null
    : staffOf(db, viewer.facilityId, today).find(person => person.id === row.keyEducatorId)?.name ?? null
  const restriction = restrictionOf(row)
  const canEdit = can(viewer.permissions, 'children.edit') && status !== 'archived' && groupRightOf(viewer, row.groupId, 'children.edit') === 'write'
    && (restriction === null || mayChangeRestricted(viewer.permissions))
  const consents = answersOf(db, [row.id]).get(row.id)!
  return {
    id: row.id,
    status,
    master: masterOf(row, keyEducatorName === null ? null : row.keyEducatorId, viewer),
    pendingGroupChange: pendingGroupChange(db, row.id),
    plannedMove: plannedMoveOf(db, viewer, row.id),
    plannedMoveHint: hasPlannedMoveAtTablet(db, viewer, row.id),
    reviews: effectiveReviews(db, viewer.facilityId, [row]).get(row.id)!,
    resubmitDocumentIds: staleDocumentReview(db, viewer.facilityId, [row]).get(row.id)?.documentIds ?? [],
    computedSchoolStart: computedSchoolStart(row.birthDate, schoolCutoffOf(db, viewer.facilityId)),
    keyEducatorName,
    futureSchoolName: schoolNameOf(db, row.futureSchoolContactId),
    futureSchoolOutOfScope: row.futureSchoolContactId !== null && !contactForFacility(db, viewer.facilityId, row.futureSchoolContactId),
    districtMatch: schoolDistrictMatcher(db, viewer.facilityId)(row),
    health: healthOf(row),
    consentQuestions: recordQuestions(db, viewer.facilityId, consents),
    consents,
    consentParents: answerParentsOf(db, [row.id]).get(row.id)!,
    consentSince: answersSinceOf(db, row.id),
    consentHistory: consentHistoryOf(db, row.id),
    contacts: listContacts(db, row.id, viewer),
    // Not among the stamps: everyone else must not even learn that something was entered.
    family: seesRestrictedMaster(viewer) ? { ...familyOf(row), stamp: stampOf(row.familyUpdatedAt, row.familyUpdatedBy) } : null,
    stamps: {
      master: stampOf(row.masterUpdatedAt, row.masterUpdatedBy),
      contacts: stampOf(row.contactsUpdatedAt, row.contactsUpdatedBy),
      health: stampOf(row.healthUpdatedAt, row.healthUpdatedBy),
      consents: stampOf(row.consentsUpdatedAt, row.consentsUpdatedBy),
    },
    leftOn: row.leftOn,
    purgeOn: row.leftOn !== null && can(viewer.permissions, 'children.manage')
      ? childRecordPurgeDate(db, row.id, row.leftOn, getChildRetentionYears(db))
      : null,
    recordStart: recordStart(row),
    ...movesAway(db, [row]).get(row.id)!,
    hasAccidentReports: childAccidentDays(db, [row.id]).has(row.id),
    canEdit,
    restriction,
    canRestrict: mayChangeRestricted(viewer.permissions),
    documents: listDocuments(db, viewer, viewer.facilityId, row.id, today),
    developmentDoc: developmentDocOf(db, viewer, row, status, today),
    meetings: meetingsOf(db, viewer, row.id, now),
    canEditMeetings: canEdit,
    notes: notesOf(db, viewer, row.id, today),
    canAddNotes: mayWriteNotes(viewer, row, today),
    canOpenConfidential: can(viewer.permissions, 'children.confidential'),
    noteEducatorId: defaultNoteEducator(db, viewer, today),
  }
}

/**
 * The facility's school cutoff for everyone who sees child records: the form computes with it the school start of a
 * child being entered, as `getChild` does for a stored one. The cutoff is not sensitive.
 */
export function childSchoolCutoff(db: Db, viewer: ChildViewer): SchoolCutoff {
  return schoolCutoffOf(db, viewer.facilityId)
}

/**
 * Only Träger and Leitung set the school start by hand (403 school_start_managers_only): for everyone else the input
 * has to carry the stored value (`stored`; null for a new child, whose school start then stays the computed one).
 */
function assertSchoolStartRight(actor: ChildActor, input: IsoDate | null, stored: IsoDate | null): void {
  if (!can(actor.permissions, 'children.manage') && input !== stored) throw new ServiceError(403, 'school_start_managers_only')
}

/**
 * The restricted master data (`RESTRICTED_KEYS`) as they are to be stored: what is left out stays (`stored`). Sending
 * any of them without `seesRestrictedMaster` is refused whatever the value (403 forbidden, as for the employees'
 * sensitive data): nothing is saved, and the answer does not tell whether a guess was right.
 */
function restrictedMaster(actor: ChildActor, input: Partial<ChildMasterInput>, stored: RestrictedMaster): RestrictedMaster {
  if (RESTRICTED_KEYS.every(key => input[key] === undefined)) return restrictedOf(stored)
  if (!seesRestrictedMaster(actor)) throw new ServiceError(403, 'forbidden')
  const text = (key: Exclude<keyof RestrictedMaster, 'registeredOn'>) => (input[key] ?? stored[key]).trim()
  return {
    ...normalizedNationalities(text('nationality'), text('secondNationality')),
    birthPlace: text('birthPlace'), denomination: text('denomination'), originCountry: text('originCountry'), livesWith: text('livesWith'),
    registeredOn: input.registeredOn === undefined ? stored.registeredOn : checkedDate(input.registeredOn),
    careRequest: text('careRequest'),
  }
}

function checkedDate(value: IsoDate | null): IsoDate | null {
  if (value !== null && !isValidIsoDate(value)) throw new ServiceError(400, 'invalid_date')
  return value
}

/**
 * Trimmed texts, valid dates, a birth date that is not in the future, a „Geschlecht“ of CHILD_GENDERS or none (400
 * child_gender_invalid), group and care type of the facility and a Bezugserzieher from the facility's staff who has
 * not left (400 key_educator_not_found otherwise). A waitlist child has no entry date (400 waitlist_has_entry) and
 * keeps its waitlist date (`storedWaitlistedOn` on an update, else today); a contract child has none.
 */
function checkedMaster(
  db: Db, facilityId: number, input: ChildMasterInput, today: IsoDate, storedWaitlistedOn: IsoDate | null = null,
): ChildMasterInput {
  const lastName = input.lastName.trim()
  const firstName = input.firstName.trim()
  if (lastName === '' || firstName === '') throw new ServiceError(400, 'name_required')
  const birthDate = checkedDate(input.birthDate)!
  if (birthDate > today) throw new ServiceError(400, 'birth_date_in_future')
  if (input.gender != null && !(CHILD_GENDERS as readonly string[]).includes(input.gender)) throw new ServiceError(400, 'child_gender_invalid')
  assertGroup(db, facilityId, input.groupId)
  assertCareType(db, facilityId, input.careTypeId)
  if (input.keyEducatorId !== null && !staffOf(db, facilityId, today).some(person => person.id === input.keyEducatorId)) {
    throw new ServiceError(400, 'key_educator_not_found')
  }
  const entryDate = checkedDate(input.entryDate)
  const waitlisted = input.admissionStatus === 'waitlist'
  if (waitlisted && entryDate !== null) throw new ServiceError(400, 'waitlist_has_entry')
  const waitlistedOn = checkedDate(input.waitlistedOn)
  return {
    ...input, lastName, firstName, birthDate,
    address: input.address.trim(),
    entryDate,
    plannedEntryDate: checkedDate(input.plannedEntryDate),
    waitlistedOn: waitlisted ? waitlistedOn ?? storedWaitlistedOn ?? today : null,
    infoMeetingDate: checkedDate(input.infoMeetingDate),
    schoolStartDate: checkedDate(input.schoolStartDate),
    primarySchool: input.primarySchool.trim(),
    schoolDistrict: input.schoolDistrict.trim(),
    note: input.note.trim(),
  }
}

/**
 * A new child of the facility with the start entry of its group history; returns its id. Without a school start the
 * computed one counts (nothing is stored, so it follows later changes of cutoff or birth date); only Träger and Leitung
 * may enter one (403 school_start_managers_only, see `assertSchoolStartRight`), and only those who see them Geburtsort,
 * Staatsangehörigkeit … (403 forbidden, see `restrictedMaster`). A record the automatic
 * leaving would take at its next run is not created (409 would_deregister, see `guardAgainstLeaving`). A person with
 * group rights creates it only in a group they may write in: 403 group_read_only for a read-only group, 404
 * group_not_found for a hidden one. `leavingChecked`: the caller checks the automatic leaving itself, once for many new
 * children in the same transaction (`schoolLeavers`; „Kinder übernehmen“), instead of once per child.
 */
export function createChild(
  db: Db, actor: ChildActor, facilityId: number, input: ChildMasterInput, now: Date = new Date(),
  options: { leavingChecked?: boolean } = {},
): number {
  const today = todayIso(now)
  // A person with group rights creates children only in a group they may write in (or without group).
  assertGroupRight(actor, input.groupId, 'write', 'group_not_found')
  assertSchoolStartRight(actor, input.schoolStartDate, null)
  const master = {
    ...checkedMaster(db, facilityId, input, today),
    // Left out: keine Angabe.
    gender: input.gender ?? null,
    ...normalizedLanguages(input.familyLanguage ?? '', input.secondFamilyLanguage ?? ''),
    cityDistrict: (input.cityDistrict ?? '').trim(),
    ...restrictedMaster(actor, input, NO_RESTRICTED),
    futureSchoolContactId: checkedFutureSchool(db, facilityId, input.futureSchoolContactId ?? null, null, withProviderSchools(actor)),
  }
  return db.transaction((tx) => {
    const assertStays = options.leavingChecked ? () => {} : guardAgainstLeaving(tx, facilityId, today)
    const id = tx.insert(children)
      .values({ ...master, facilityId, createdAt: now.toISOString(), ...sectionStamp('master', actor.id, now) })
      .returning({ id: children.id }).get().id
    recordStartGroup(tx, id, master.groupId, actor.id, now)
    assertStays(id)
    return id
  })
}

/**
 * Saves the master data. Only Träger and Leitung change the school start: everyone else leaves it out (the stored one
 * stays) or sends the stored one (403 school_start_managers_only for another value, clearing included). A child that has already started (active) cannot become a Vormerkung any more
 * (400 waitlist_after_start); one that becomes a Vormerkung loses its planned group change, and its
 * planned move to another facility is ended (returns whether there was one, for the caller to log). Geburtsort,
 * Staatsangehörigkeit … (`RESTRICTED_KEYS`) stay as stored when left out, and are refused from anyone who may not see them
 * (`restrictedMaster`).
 *
 * Another group than the one the form was loaded with (`baseGroupId`; left out: the stored one) is a direct group
 * change and goes into the group history (see `changeGroupDirectly`, which judges on the stored record). The group
 * the form was loaded with is none, whatever the stored group is by now: a form that was open while a planned change
 * was applied, or that is saved on the change day before the daily run, never undoes that change. The group it sends
 * is not even looked at then (it may have been deleted since). A chosen group must be one the actor may write in
 * (403 group_read_only for a read-only group, 404 group_not_found for a hidden one).
 *
 * A save after which the automatic leaving would deregister the child at its next run, though it would not have
 * before, is refused and nothing of it is stored (409 would_deregister, see `guardAgainstLeaving`): clearing a later
 * school start, another birth or entry date, a contract for a Vormerkung, a group change on the school start day.
 */
export function updateChildMaster(
  db: Db, actor: ChildActor, facilityId: number, id: number, input: ChildMasterUpdateInput, today: IsoDate,
  now: Date = new Date(),
): boolean {
  // The group stored before the due changes are settled: what a form without `baseGroupId` was loaded with.
  const storedGroupId = loadChild(db, facilityId, id).groupId
  const row = loadEditableChild(db, actor, facilityId, id, today, now)
  if (input.admissionStatus === 'waitlist' && childStatus(row, today) === 'active') {
    throw new ServiceError(400, 'waitlist_after_start')
  }
  const {
    baseGroupId = storedGroupId, schoolStartDate = row.schoolStartDate, futureSchoolContactId = row.futureSchoolContactId,
    // Left out (a page from before the field): the stored „Geschlecht“ stays.
    gender = row.gender, familyLanguage = row.familyLanguage, secondFamilyLanguage = row.secondFamilyLanguage,
    cityDistrict = row.cityDistrict, ...rest
  } = input
  assertSchoolStartRight(actor, schoolStartDate, row.schoolStartDate)
  const fields = {
    ...rest, schoolStartDate, gender, ...normalizedLanguages(familyLanguage, secondFamilyLanguage), cityDistrict: cityDistrict.trim(),
    ...restrictedMaster(actor, input, row),
    futureSchoolContactId: checkedFutureSchool(db, facilityId, futureSchoolContactId, row.futureSchoolContactId, withProviderSchools(actor)),
  }
  const groupChosen = fields.groupId !== baseGroupId
  // A person with group rights moves a child only into a group they may write in (or out of every group).
  if (groupChosen) assertGroupRight(actor, fields.groupId, 'write', 'group_not_found')
  const master = checkedMaster(
    db, facilityId, { ...fields, groupId: groupChosen ? fields.groupId : row.groupId }, today, row.waitlistedOn,
  )
  // A waitlist child cannot have left: the purge job keys on leftOn and must never delete a waitlist record.
  const leftOn = master.admissionStatus === 'waitlist' ? { leftOn: null } : {}
  return db.transaction((tx) => {
    // A change whose day has come is applied first, so this save clears the markers it sets.
    settleDue(tx, id, today, now)
    const assertStays = guardAgainstLeaving(tx, facilityId, today, id)
    if (groupChosen) changeGroupDirectly(tx, actor, row, master.groupId, today, now)
    // A Vormerkung has no planned group change, as a child who left has none after its leaving day.
    if (master.admissionStatus === 'waitlist') dropPlannedChanges(tx, id, today, now)
    const endsMove = master.admissionStatus === 'waitlist' && endPlannedMove(tx, id, 'ended_waitlist', today)
    // The group itself is only ever written through the history, so it cannot drift from it.
    const { groupId: _, ...rest } = master
    tx.update(children).set({
      ...rest, ...leftOn, ...clearedReviews('careType', 'keyEducator'), ...sectionStamp('master', actor.id, now),
    }).where(eq(children.id, id)).run()
    assertStays(id)
    return endsMove
  })
}

/**
 * „Übernehmen“: the school of the child's school district (by the facility's street list) becomes its „künftige Schule“,
 * with the write rules of the master data. Only while the child has none yet, and only the school the page showed
 * (`contactId`): 409 school_district_changed when the address, the list or its school changed meanwhile,
 * 409 future_school_already_set when somebody chose one meanwhile.
 */
export function adoptDistrictSchool(
  db: Db, actor: ChildActor, facilityId: number, id: number, contactId: number, today: IsoDate, now: Date = new Date(),
): void {
  const row = loadEditableChild(db, actor, facilityId, id, today, now)
  if (row.futureSchoolContactId !== null) throw new ServiceError(409, 'future_school_already_set')
  const match = schoolDistrictMatcher(db, facilityId)(row)
  if (match?.status !== 'match' || match.contactId !== contactId || !match.canAdopt) throw new ServiceError(409, 'school_district_changed')
  db.update(children).set({ futureSchoolContactId: checkedFutureSchool(db, facilityId, contactId, null, withProviderSchools(actor)), ...sectionStamp('master', actor.id, now) })
    .where(eq(children.id, id)).run()
}

/**
 * Saves the health section. The Gesundheitshinweise, the Kinderarzt, the Krankenkasse and the medications are only changed when given (a page from before they
 * existed sends neither); the other fields always.
 */
export function updateChildHealth(
  db: Db, actor: ChildActor, facilityId: number, id: number, input: ChildHealthSaveInput, today: IsoDate,
  now: Date = new Date(),
): void {
  loadEditableChild(db, actor, facilityId, id, today, now)
  settleDue(db, id, today, now)
  const health: ChildHealthSaveInput = {
    measlesProof: input.measlesProof,
    measlesProofDate: checkedDate(input.measlesProofDate),
    infectionBriefingDate: checkedDate(input.infectionBriefingDate),
    allergies: input.allergies.trim(),
    ...(input.healthNotes !== undefined && { healthNotes: input.healthNotes.trim() }),
    ...(input.pediatricianName !== undefined && { pediatricianName: input.pediatricianName.trim() }),
    ...(input.pediatricianPhone !== undefined && { pediatricianPhone: input.pediatricianPhone.trim() }),
    ...(input.healthInsurance !== undefined && { healthInsurance: input.healthInsurance.trim() }),
    ...(input.medications !== undefined && { medications: input.medications.trim() }),
  }
  db.update(children).set({ ...health, ...clearedReviews('health'), ...sectionStamp('health', actor.id, now) })
    .where(eq(children.id, id)).run()
}

/**
 * Saves the answers to the given consent questions of the facility (null = keine Angabe); the other answers stay. Only
 * visible questions can be answered (see `saveAnswers`: each change is stamped and kept in the history); the write rules
 * are those of every change of the record.
 */
export function updateChildConsents(
  db: Db, actor: ChildActor, facilityId: number, id: number, input: ConsentAnswerInput[], today: IsoDate,
  now: Date = new Date(),
): void {
  loadEditableChild(db, actor, facilityId, id, today, now)
  settleDue(db, id, today, now)
  db.transaction((tx) => {
    saveAnswers(tx, facilityId, id, input, { id: actor.id, name: actor.name }, now)
    tx.update(children).set({ ...clearedReviews('consents'), ...sectionStamp('consents', actor.id, now) })
      .where(eq(children.id, id)).run()
  })
}

/**
 * Confirms a section after a group change: its marker goes away. A section without marker is left as it is (no stamp).
 * The same write rules as for every change of the record apply (archived: 409 child_archived / 404 child_not_found).
 */
export function confirmSection(
  db: Db, actor: ChildActor, facilityId: number, childId: number, section: ReviewSection, today: IsoDate,
  now: Date = new Date(),
): void {
  loadEditableChild(db, actor, facilityId, childId, today, now)
  // A marker a due change sets is set first, so confirming also clears it.
  settleDue(db, childId, today, now)
  if (loadChild(db, facilityId, childId)[REVIEW_COLUMN[section]] === null) return
  const stampSection = REVIEW_STAMP_SECTION[section]
  db.update(children).set({ ...clearedReviews(section), ...(stampSection && sectionStamp(stampSection, actor.id, now)) })
    .where(eq(children.id, childId)).run()
}

/**
 * The open markers of the rows. The documents marker only counts while something is still stale – a required document
 * type, or one of the documents chosen in the group change (see `staleDocumentTypes`): without one there is nothing to
 * upload and nothing to confirm.
 */
function effectiveReviews(db: Db, facilityId: number, rows: ChildRow[]): Map<number, Partial<Record<ReviewSection, IsoDate>>> {
  const stale = staleDocumentTypes(db, facilityId, rows)
  return new Map(rows.map((row) => {
    const reviews = openReviews(row)
    if (stale.get(row.id)?.length === 0) delete reviews.documents
    return [row.id, reviews]
  }))
}

/**
 * The facility's active children with sections still to be confirmed, in the order of the child list; only those whose
 * group the viewer's group access (`groups`, null = every group) lets them see.
 */
export function listOpenReviews(db: Db, facilityId: number, today: IsoDate, groups: GroupAccess | null): OpenChildDto[] {
  const rows = db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === 'active' && seesGroup(groups, row.groupId))
    .sort(listOrder(db, facilityId))
  const reviews = effectiveReviews(db, facilityId, rows)
  return rows
    .map(row => ({
      id: row.id,
      name: `${row.firstName} ${row.lastName}`,
      groupId: row.groupId,
      sections: Object.keys(reviews.get(row.id)!) as ReviewSection[],
    }))
    .filter(item => item.sections.length > 0)
}

/**
 * The next birthday of every active child of the facility whose group the viewer's group access (`groups`, null = every
 * group) lets them see, soonest first (the screens cut off what they show).
 */
export function listBirthdays(db: Db, facilityId: number, today: IsoDate, groups: GroupAccess | null): BirthdayDto[] {
  return db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === 'active' && seesGroup(groups, row.groupId))
    .map(row => ({ row, birthday: nextBirthday(row.birthDate, today) }))
    .sort((a, b) => a.birthday.date.localeCompare(b.birthday.date) || byName(a.row, b.row))
    .map(({ row, birthday }) => ({
      childId: row.id,
      name: `${row.firstName} ${row.lastName}`,
      birthDate: row.birthDate,
      groupId: row.groupId,
      date: birthday.date,
      turns: birthday.turns,
    }))
}

/**
 * The values of the Excel-like overview tables for the facility's active children whose group the viewer sees, in the
 * order of the child list: the answers to the facility's consent questions, health fields, birth date, address, future
 * school and the contacts in the record's order (without their internal note) and the parent meetings newest first
 * (date, start, kind, planned at `now`; never the confidential note, not even for Leitung and Träger) and the
 * observations as the record lists them for the viewer (Bögen and PDF observations, see `overviewFormsOf`). Contacts,
 * answers, meetings and observations of children the viewer does not see are never read. `groups` are the listed children's groups in
 * the groups' order, children without group last (`{ id: null, name: '' }`); `sheets` the facility's tabs and
 * `questions` all its consent questions (hidden ones included, a tab may still show them).
 */
export function childrenOverview(db: Db, viewer: ChildViewer, today: IsoDate, now: Date = new Date()): ChildrenOverviewDto {
  const { facilityId } = viewer
  const rows = db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === 'active' && seesGroup(viewer.groups, row.groupId))
    .sort(listOrder(db, facilityId))
  const ids = rows.map(row => row.id)
  const contactsOf = new Map<number, OverviewContactDto[]>(ids.map(id => [id, []]))
  if (ids.length > 0) {
    for (const contact of db.select().from(childContacts).where(inArray(childContacts.childId, ids))
      .orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all()) {
      contactsOf.get(contact.childId)!.push({
        name: contact.name, relation: contact.relation, phoneHome: contact.phoneHome, phoneMobile: contact.phoneMobile,
        phoneWork: contact.phoneWork, email: contact.email, isGuardian: contact.isGuardian, mayPickUp: contact.mayPickUp,
        contactBan: contact.contactBan, contactBanNote: contact.contactBanNote,
        callRankMobile: contact.callRankMobile, callRankHome: contact.callRankHome, callRankWork: contact.callRankWork,
      })
    }
  }
  const meetingsOfChild = overviewMeetingsOf(db, ids, now)
  const formsOfChild = overviewFormsOf(db, viewer, ids)
  const answers = answersOf(db, ids)
  const parents = answerParentsOf(db, ids)
  const schools = schoolNames(db, rows.map(row => row.futureSchoolContactId))
  const listed = new Set(rows.map(row => row.groupId))
  const groups: ChildrenOverviewDto['groups'] = listGroups(db, facilityId)
    .filter(group => listed.has(group.id)).map(group => ({ id: group.id, name: group.name }))
  if (listed.has(null)) groups.push({ id: null, name: '' })
  return {
    groups,
    children: rows.map(row => ({
      id: row.id,
      lastName: row.lastName,
      firstName: row.firstName,
      groupId: row.groupId,
      birthDate: row.birthDate,
      address: row.address,
      school: row.futureSchoolContactId === null ? '' : schools.get(row.futureSchoolContactId) ?? '',
      consents: answers.get(row.id)!,
      consentParents: parents.get(row.id)!,
      ...healthOf(row),
      contacts: contactsOf.get(row.id)!,
      meetings: meetingsOfChild.get(row.id)!,
      forms: formsOfChild.get(row.id)!,
    })),
    sheets: listOverviewSheets(db, facilityId),
    questions: consentQuestionsOf(db, facilityId),
  }
}

/**
 * Registers the leaving day: today, in the future or up to a year back (400 left_on_too_early otherwise), and never
 * before the record's start (recordStart; 400 left_on_before_entry with `details.entryDate`, `movedIn` when that is the
 * move day of a record moved in, `started` when the child has started): a child that never
 * attended is deleted instead (deleteChildRecord). A child without entry day keeps the year-back rule only. A waitlist
 * child cannot leave, only be deleted (400 waitlist_cannot_leave). A planned group change after the leaving day is
 * deleted with it; a planned move to another facility stays (the child leaves here and comes there). The move and the automatic leaving of school children set their leaving day themselves.
 */
export function leaveChild(db: Db, facilityId: number, id: number, leftOn: IsoDate, today: IsoDate): void {
  const row = loadChild(db, facilityId, id)
  if (row.admissionStatus === 'waitlist') throw new ServiceError(400, 'waitlist_cannot_leave')
  if (!isValidIsoDate(leftOn)) throw new ServiceError(400, 'invalid_date')
  // A year back from today (29 February falls on 28 February).
  if (leftOn < purgeDate(today, -1)) throw new ServiceError(400, 'left_on_too_early')
  const start = recordStart(row)
  if (start !== null && leftOn < start) {
    throw new ServiceError(400, 'left_on_before_entry', { entryDate: start, movedIn: start !== row.entryDate, started: row.entryDate! <= today })
  }
  db.transaction(tx => registerLeaving(tx, id, leftOn))
}

/**
 * Takes the leaving back: the child is active (or planned) again. While the facility deregisters school children
 * automatically, a child the next run would take again at once (see `schoolLeavers`: its school start is reached and
 * no group for school children makes it stay) needs a new school start after today, which is stored as its manual one
 * (400 school_start_required otherwise, and the leaving stays). With the switch off, and for every other child,
 * `newSchoolStart` is not needed and left unused: nothing deregisters the child again, and the Träger sees it in the
 * preview before switching on. A child that has not left stays as it is. The old record of a child moved to another
 * facility stays left while its new record exists (409 child_moved_away): the child would count twice otherwise.
 */
export function unleaveChild(
  db: Db, facilityId: number, id: number, today: IsoDate, newSchoolStart?: IsoDate, now: Date = new Date(),
): void {
  const row = loadChild(db, facilityId, id)
  if (row.leftOn === null) return
  if (!movesAway(db, [row]).get(id)!.canUnleave) throw new ServiceError(409, 'child_moved_away')
  // The group history decides: a change whose day has come counts as applied first, as for every write that judges on it.
  settleDue(db, id, today, now)
  db.transaction((tx) => {
    tx.update(children).set({ leftOn: null }).where(eq(children.id, id)).run()
    // Judged on the record as it is now, without its leaving day; refusing rolls that back.
    if (!leavesAtNextRun(tx, facilityId, id, today)) return
    if (newSchoolStart === undefined) throw new ServiceError(400, 'school_start_required')
    if (!isValidIsoDate(newSchoolStart)) throw new ServiceError(400, 'invalid_date')
    if (newSchoolStart <= today) throw new ServiceError(400, 'school_start_required')
    tx.update(children).set({ schoolStartDate: newSchoolStart }).where(eq(children.id, id)).run()
  })
}

/**
 * Deletes the record at once; contacts and documents go with it (ON DELETE CASCADE). A move to or from another facility
 * whose other record is gone already goes too, so no name, birth date or title of the „Verschiebe-Protokoll“ outlives
 * both records; while the other record exists it keeps the protocol (this side's id becomes null by its foreign key).
 */
export function deleteChild(db: Db, facilityId: number, id: number): void {
  loadChild(db, facilityId, id)
  db.transaction((tx) => {
    tx.delete(childMoves).where(or(
      and(eq(childMoves.fromChildId, id), isNull(childMoves.toChildId)),
      and(eq(childMoves.toChildId, id), isNull(childMoves.fromChildId)),
    )).run()
    tx.delete(children).where(eq(children.id, id)).run()
  })
}

/**
 * Deleting a record from the child pages (spec Löschübersicht §1). The Leitung deletes a planned child (waitlist, or a
 * contract that has not started; e.g. a wrong entry) without accident reports; an active child, or a planned one with
 * accident reports (kept 5 years, DGUV Vorschrift 1 § 24 Abs. 6), is refused with 409 child_delete_use_archive / 409
 * child_has_accident_reports: it leaves first and goes through the archive. An archived record only the Träger deletes
 * (403 archived_child_provider_only), after the retention period under Mehr → Löschfristen or at once („Sofort
 * löschen“, for wrong entries; the archive warns about accident reports still to be kept). A planned child with
 * attendance is refused too (409 child_has_attendance): it did attend, its entry day is wrong. The group history is no
 * such proof (a planned change is applied on its day whether or not the child has started) and is not checked.
 */
export function deleteChildRecord(
  db: Db, actor: { permissions: ReadonlySet<PermissionKey> }, facilityId: number, id: number, today: IsoDate,
): void {
  const row = loadChild(db, facilityId, id)
  const status = childStatus(row, today)
  if (status === 'archived' && !can(actor.permissions, 'children.deleteArchived')) {
    throw new ServiceError(403, 'archived_child_provider_only')
  }
  if (status === 'active') throw new ServiceError(409, 'child_delete_use_archive')
  if (status === 'planned' && childAccidentDays(db, [id]).has(id)) throw new ServiceError(409, 'child_has_accident_reports')
  // „Planned“ is no proof the child never came: an entry day moved into the future by mistake makes an attending child
  // planned again. Attendance (a day of the attendance list: stays, absences, notes) proves it did.
  if (status === 'planned' && hasAttendance(db, id)) throw new ServiceError(409, 'child_has_attendance')
  deleteChild(db, facilityId, id)
}

/** Whether the child has a day in the attendance list (its stays and absences hang on such a day). */
function hasAttendance(db: Db, id: number): boolean {
  return db.select({ id: childAttendanceDays.id }).from(childAttendanceDays).where(eq(childAttendanceDays.childId, id)).get() !== undefined
}

/**
 * The facility's archived children, the latest leaving first, with the day from which their record may be deleted
 * (later while an accident report is younger than 5 years, childPurgeDate) and the accident reports still to be kept
 * today (accidentHoldOf; „Sofort löschen“ warns about them). A record moved to another facility names the latest move
 * (`movedTo`: the target's name as the move stored it, as in the record's note and „Verschiebe-Protokoll“, which the
 * same managers read, and the move day); while the new record exists its leaving cannot be taken back (`canUnleave`
 * false, unleaveChild answers 409 child_moved_away). `movesAway`: a move of the child is still planned and would go with
 * the record; `withMoves` (the office) adds its day and facility.
 */
export function listArchive(db: Db, facilityId: number, today: IsoDate, options: { withMoves?: boolean } = {}): ArchivedChildDto[] {
  const years = getChildRetentionYears(db)
  const rows = db.select().from(children).where(eq(children.facilityId, facilityId)).all()
    .filter(row => childStatus(row, today) === 'archived')
    .sort((a, b) => b.leftOn!.localeCompare(a.leftOn!) || byName(a, b))
  const accidents = childAccidentDays(db, rows.map(row => row.id))
  const moves = movesAway(db, rows)
  const planned = plannedMoveTargets(db)
  return rows.map((row) => {
    const days = accidents.get(row.id) ?? []
    const plannedMove = planned.get(row.id)
    return {
      id: row.id,
      name: `${row.firstName} ${row.lastName}`,
      leftOn: row.leftOn!,
      purgeOn: childPurgeDate(row.leftOn!, years, days.at(-1) ?? null),
      accidentHold: accidentHoldOf(days, today),
      ...moves.get(row.id)!,
      ...(plannedMove && { movesAway: true as const, ...(options.withMoves && { plannedMove }) }),
    }
  })
}

/**
 * For each record, its move away (archive row and record page, see ArchivedChildDto): `movedTo` names the latest move
 * (the target's name as stored with it, and the move day) while the record's leaving day is the one the move set or an
 * earlier one (before the move day) – not after the move was undone and the child left again later; `canUnleave` is
 * false while the new record of a move exists (unleaveChild answers 409 child_moved_away). `movedBeforeStart`: that move
 * came before the record started (neverStarted, or no entry day at all: a Vormerkung or an undated contract), so no
 * leaving day is shown – 'moveDay' when the record still has an entry of the move day (stamped or absent, see
 * moveDays: the child was expected or there that day), else 'sameDay' when it was on the day the record itself was
 * moved in (a move corrected right away), else 'beforeStart'.
 */
function movesAway(
  db: Db, rows: { id: number; leftOn: IsoDate | null; entryDate: IsoDate | null; facilitySince: IsoDate | null }[],
): Map<number, Pick<ArchivedChildDto, 'movedTo' | 'movedBeforeStart' | 'canUnleave'>> {
  const ids = rows.map(row => row.id)
  const latest = new Map<number, { facilityName: string; date: IsoDate }>()
  const blocked = new Set<number>()
  if (ids.length > 0) {
    // Oldest first, so the latest move of a record wins.
    for (const move of db.select({
      fromChildId: childMoves.fromChildId, toChildId: childMoves.toChildId, name: childMoves.toFacilityName, date: childMoves.date,
    }).from(childMoves).where(inArray(childMoves.fromChildId, ids)).orderBy(asc(childMoves.date), asc(childMoves.id)).all()) {
      latest.set(move.fromChildId!, { facilityName: move.name, date: move.date })
      if (move.toChildId !== null) blocked.add(move.fromChildId!)
    }
  }
  const movedOf = (row: (typeof rows)[number]) => {
    const move = latest.get(row.id)
    return move && row.leftOn !== null && row.leftOn < move.date ? move : null
  }
  const notStarted = (row: (typeof rows)[number]) => row.entryDate === null || neverStarted(row)
  // Only the move day of each not-started record moved away is looked up (an entry then names it neutrally).
  const attended = entriesOn(db, rows.flatMap((row) => {
    const movedTo = movedOf(row)
    return movedTo && notStarted(row) ? [{ childId: row.id, date: movedTo.date }] : []
  }))
  return new Map(rows.map((row) => {
    const movedTo = movedOf(row)
    return [row.id, {
      movedTo,
      movedBeforeStart: movedTo === null || !notStarted(row)
        ? null
        : attended.has(row.id) ? 'moveDay' : row.facilitySince === movedTo.date ? 'sameDay' : 'beforeStart',
      canUnleave: !blocked.has(row.id),
    }]
  }))
}
