import { asc, eq, max } from 'drizzle-orm'
import { CALL_PHONES, CALL_RANK_FIELD, PHONE_FIELD, type CallRanks } from '../../shared/domain/callOrder'
import { isEmailAddress } from '../../shared/domain/contacts'
import { isValidIsoDate } from '../../shared/domain/dates'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildContactDetails, ChildContactDto, ChildContactInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { childContacts, children } from '../db/schema'
import { clearedReviews, loadEditableChild, sectionStamp } from '../lib/childRecord'
import { seesRestrictedMaster, type ChildActor, type ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { settleDue } from './childGroupChanges'

type ContactRow = typeof childContacts.$inferSelect

/** What only Leitung and Träger see of a contact (seesRestrictedMaster). */
export const contactDetailsOf = (row: ChildContactDetails): ChildContactDetails => ({
  salutation: row.salutation, title: row.title, address: row.address, birthDate: row.birthDate, denomination: row.denomination,
  nationality: row.nationality, occupation: row.occupation,
})

function toDto(row: ContactRow, details: boolean): ChildContactDto {
  return {
    id: row.id, name: row.name, relation: row.relation, phoneHome: row.phoneHome, phoneMobile: row.phoneMobile,
    phoneWork: row.phoneWork, email: row.email, isGuardian: row.isGuardian, mayPickUp: row.mayPickUp,
    callRankMobile: row.callRankMobile, callRankHome: row.callRankHome, callRankWork: row.callRankWork,
    contactBan: row.contactBan, contactBanNote: row.contactBanNote, note: row.note,
    ...(details && contactDetailsOf(row)),
  }
}

/** The child's contacts in their order, with their details (Anrede, Anschrift …) only for a viewer who sees them. */
export function listContacts(db: Db, childId: number, viewer: Pick<ChildViewer, 'permissions' | 'onTablet'>): ChildContactDto[] {
  const details = seesRestrictedMaster(viewer)
  return db.select().from(childContacts).where(eq(childContacts.childId, childId))
    .orderBy(asc(childContacts.sortOrder), asc(childContacts.id)).all().map(row => toDto(row, details))
}

/**
 * The details sent, trimmed; left out they stay. Sending any without the right to see them is refused whatever the
 * value (403 forbidden, as in the Stammdaten).
 */
function checkedDetails(actor: ChildActor, input: ChildContactInput, today: IsoDate): Partial<ChildContactDetails> {
  const { salutation, title, address, birthDate, denomination, nationality, occupation } = input
  const texts = Object.entries({ salutation, title, address, denomination, nationality, occupation }).filter(([, value]) => value !== undefined)
  if (texts.length === 0 && birthDate === undefined) return {}
  if (!seesRestrictedMaster(actor)) throw new ServiceError(403, 'forbidden')
  if (birthDate && !isValidIsoDate(birthDate)) throw new ServiceError(400, 'invalid_date')
  if (birthDate && birthDate > today) throw new ServiceError(400, 'birth_date_in_future')
  return { ...Object.fromEntries(texts.map(([key, value]) => [key, value!.trim()])), ...(birthDate !== undefined && { birthDate }) }
}

/** „Anrufen als Nr.“ to store: as sent (left out: as stored), but none at an empty phone and none with a contact ban. */
function checkedRanks(input: ChildContactInput): Partial<CallRanks> {
  return Object.fromEntries(CALL_PHONES
    .map(phone => [CALL_RANK_FIELD[phone], input.contactBan || input[PHONE_FIELD[phone]] === '' ? null : input[CALL_RANK_FIELD[phone]]] as const)
    .filter(([, rank]) => rank !== undefined))
}

/** What a save sends: a page loaded before 0194 still has `emergencyRank`, one „Anrufen als Nr.“ for the whole person, and none per phone. */
type ContactBody = ChildContactInput & { emergencyRank?: number | null }

/**
 * Such a number cannot be stored. When the contact would then be without any, it would be lost silently: 400
 * event_page_outdated („bitte neu laden“, a text that page already has; it could not show a new one). A contact that keeps
 * numbers is saved: whether the one sent was changed there cannot be told.
 */
function assertNoLostRank({ emergencyRank, ...input }: ContactBody, ranks: Partial<CallRanks>, stored: CallRanks | null): void {
  if ((emergencyRank ?? null) === null || CALL_PHONES.some(phone => input[CALL_RANK_FIELD[phone]] !== undefined)) return
  const kept = { ...stored, ...ranks }
  if (CALL_PHONES.every(phone => (kept[CALL_RANK_FIELD[phone]] ?? null) === null)) throw new ServiceError(400, 'event_page_outdated')
}

/** Trimmed values; a name is required, an e-mail address must be one (left out: as stored), and a banned person neither may pick up nor is called and has a reason. */
function checkedContact(actor: ChildActor, body: ContactBody, today: IsoDate, stored: CallRanks | null): ChildContactInput {
  const { emergencyRank: _, ...input } = body
  const checked = {
    ...input,
    ...checkedDetails(actor, input, today),
    name: input.name.trim(),
    relation: input.relation.trim(),
    phoneHome: input.phoneHome.trim(),
    phoneMobile: input.phoneMobile.trim(),
    phoneWork: input.phoneWork.trim(),
    ...(input.email !== undefined && { email: input.email.trim() }),
    contactBanNote: input.contactBanNote.trim(),
    note: input.note.trim(),
  }
  if (checked.name === '') throw new ServiceError(400, 'contact_name_required')
  if (checked.email && !isEmailAddress(checked.email)) throw new ServiceError(400, 'contact_email_invalid')
  if (checked.contactBan) {
    if (checked.mayPickUp || CALL_PHONES.some(phone => (checked[CALL_RANK_FIELD[phone]] ?? null) !== null)) throw new ServiceError(400, 'contact_ban_conflict')
    if (checked.contactBanNote === '') throw new ServiceError(400, 'contact_ban_note_required')
  }
  const ranks = checkedRanks(checked)
  assertNoLostRank(body, ranks, stored)
  return { ...checked, ...ranks }
}

/** The contact, which must belong to a child of the facility (otherwise 404 contact_not_found). */
function loadContact(db: Db, facilityId: number, contactId: number): ContactRow {
  const row = db.select({ contact: childContacts, facilityId: children.facilityId }).from(childContacts)
    .innerJoin(children, eq(children.id, childContacts.childId))
    .where(eq(childContacts.id, contactId)).get()
  if (!row || row.facilityId !== facilityId) throw new ServiceError(404, 'contact_not_found')
  return row.contact
}

/**
 * The contact and its child for a change: the contact must belong to a child of the facility (404 contact_not_found)
 * and the child must not be archived (managers: 409 child_archived; everybody else gets the contact's own 404
 * contact_not_found, so nothing reveals an archived child's record).
 */
function loadEditableContact(
  db: Db, actor: ChildActor, facilityId: number, contactId: number, today: IsoDate, now: Date,
): ContactRow {
  const contact = loadContact(db, facilityId, contactId)
  try {
    loadEditableChild(db, actor, facilityId, contact.childId, today, now)
  }
  catch (error) {
    if (error instanceof ServiceError && error.code === 'child_not_found') throw new ServiceError(404, 'contact_not_found')
    throw error
  }
  return contact
}

/**
 * Every contact write stamps the section and counts as confirming it after a group change; a change whose day has
 * come is applied first, so the marker it sets is cleared too.
 */
function stamp(db: Db, childId: number, actor: ChildActor, today: IsoDate, now: Date): void {
  settleDue(db, childId, today, now)
  db.update(children).set({ ...sectionStamp('contacts', actor.id, now), ...clearedReviews('contacts') })
    .where(eq(children.id, childId)).run()
}

/** A new contact at the end of the child's list; returns its id. */
export function addContact(
  db: Db, actor: ChildActor, facilityId: number, childId: number, input: ContactBody, today: IsoDate,
  now: Date = new Date(),
): number {
  loadEditableChild(db, actor, facilityId, childId, today, now)
  const checked = checkedContact(actor, input, today, null)
  return db.transaction((tx) => {
    const sortOrder = (tx.select({ value: max(childContacts.sortOrder) }).from(childContacts)
      .where(eq(childContacts.childId, childId)).get()?.value ?? -1) + 1
    const { id } = tx.insert(childContacts).values({ ...checked, childId, sortOrder }).returning({ id: childContacts.id }).get()
    stamp(tx, childId, actor, today, now)
    return id
  })
}

export function updateContact(
  db: Db, actor: ChildActor, facilityId: number, contactId: number, input: ContactBody, today: IsoDate,
  now: Date = new Date(),
): void {
  const contact = loadEditableContact(db, actor, facilityId, contactId, today, now)
  const checked = checkedContact(actor, input, today, contact)
  db.transaction((tx) => {
    tx.update(childContacts).set(checked).where(eq(childContacts.id, contactId)).run()
    stamp(tx, contact.childId, actor, today, now)
  })
}

export function deleteContact(
  db: Db, actor: ChildActor, facilityId: number, contactId: number, today: IsoDate, now: Date = new Date(),
): void {
  const contact = loadEditableContact(db, actor, facilityId, contactId, today, now)
  db.transaction((tx) => {
    tx.delete(childContacts).where(eq(childContacts.id, contactId)).run()
    stamp(tx, contact.childId, actor, today, now)
  })
}

/** Puts the child's contacts in the given order; the ids must be exactly the child's contacts (400 invalid_order). */
export function reorderContacts(
  db: Db, actor: ChildActor, facilityId: number, childId: number, ids: number[], today: IsoDate,
  now: Date = new Date(),
): void {
  loadEditableChild(db, actor, facilityId, childId, today, now)
  const existing = new Set(listContacts(db, childId, actor).map(contact => contact.id))
  if (ids.length !== existing.size || new Set(ids).size !== ids.length || !ids.every(id => existing.has(id))) {
    throw new ServiceError(400, 'invalid_order')
  }
  db.transaction((tx) => {
    ids.forEach((id, index) => tx.update(childContacts).set({ sortOrder: index }).where(eq(childContacts.id, id)).run())
    stamp(tx, childId, actor, today, now)
  })
}
