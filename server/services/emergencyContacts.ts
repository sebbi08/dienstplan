import { and, asc, count, desc, eq, inArray, lte, max } from 'drizzle-orm'
import type { IsoDate } from '../../shared/domain/types'
import type {
  EmergencyContactChangeAction, EmergencyContactChangeDto, EmergencyContactDto, EmergencyContactInput, EmergencyContactListRowDto,
  SessionUser,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { employeeEmergencyContactLog, employeeEmergencyContacts, employees } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { assertEmployee } from './employees'
import { actorName } from './formTemplates'
import { loadEmployees } from './queries'

/**
 * Emergency contacts (Notfallkontakte) of the facility's employees. Leitung and Träger keep them on the employee page
 * (the routes ask for employees.view to read, employees.edit to write). An employee with an own account keeps their own
 * under „Meine Pflichttermine“ (the `*My*` functions: the employee follows from the session alone, never from the
 * request; never the tablet, never anybody else's contacts). Colleagues see them at the unlocked tablet only if the
 * employee consented (staffEmergencyConsent.ts), without the note. The order is the call order: the first contact is
 * called first. Every change keeps who and when on the contact and in a log (no old values).
 */

type ContactRow = typeof employeeEmergencyContacts.$inferSelect

/** Who makes a change and when. */
interface Change { by: string; at: string }

function changeBy(db: Db, user: SessionUser, now: Date): Change {
  return { by: actorName(db, user), at: now.toISOString() }
}

function toDto(row: ContactRow): EmergencyContactDto {
  return {
    id: row.id, name: row.name, relation: row.relation, phone: row.phone, phone2: row.phone2, note: row.note,
    updatedAt: row.updatedAt, updatedByName: row.updatedByName,
  }
}

const inOrder = [asc(employeeEmergencyContacts.sortOrder), asc(employeeEmergencyContacts.id)]

function contactsOf(db: Db, employeeId: number): EmergencyContactDto[] {
  return db.select().from(employeeEmergencyContacts).where(eq(employeeEmergencyContacts.employeeId, employeeId))
    .orderBy(...inOrder).all().map(toDto)
}

/** Trimmed values; name (400 emergency_contact_name_required) and phone (400 emergency_contact_phone_required) are required. */
function checkedContact(input: EmergencyContactInput): EmergencyContactInput {
  const checked = {
    name: input.name.trim(), relation: input.relation.trim(), phone: input.phone.trim(), phone2: input.phone2.trim(),
    note: input.note.trim(),
  }
  if (checked.name === '') throw new ServiceError(400, 'emergency_contact_name_required')
  if (checked.phone === '') throw new ServiceError(400, 'emergency_contact_phone_required')
  return checked
}

/** At most this many contacts per person, for everybody (own account and office): 400 emergency_contact_limit. */
export const MAX_EMERGENCY_CONTACTS = 10
/** The log keeps the newest this many changes per person; older ones go on the next write. */
export const CONTACT_LOG_KEEP = 200

function log(db: Db, employeeId: number, action: EmergencyContactChangeAction, change: Change): void {
  db.insert(employeeEmergencyContactLog).values({ employeeId, action, byName: change.by, at: change.at }).run()
  const oldest = db.select({ id: employeeEmergencyContactLog.id }).from(employeeEmergencyContactLog)
    .where(eq(employeeEmergencyContactLog.employeeId, employeeId)).orderBy(desc(employeeEmergencyContactLog.id))
    .limit(1).offset(CONTACT_LOG_KEEP).get()
  if (oldest) {
    db.delete(employeeEmergencyContactLog).where(and(
      eq(employeeEmergencyContactLog.employeeId, employeeId), lte(employeeEmergencyContactLog.id, oldest.id),
    )).run()
  }
}

// The writes, once the employee (or the contact) has been checked by the caller.

function insertContact(db: Db, employeeId: number, input: EmergencyContactInput, change: Change): number {
  const checked = checkedContact(input)
  return db.transaction((tx) => {
    const existing = tx.select({ n: count() }).from(employeeEmergencyContacts)
      .where(eq(employeeEmergencyContacts.employeeId, employeeId)).get()?.n ?? 0
    if (existing >= MAX_EMERGENCY_CONTACTS) throw new ServiceError(400, 'emergency_contact_limit')
    const sortOrder = (tx.select({ value: max(employeeEmergencyContacts.sortOrder) }).from(employeeEmergencyContacts)
      .where(eq(employeeEmergencyContacts.employeeId, employeeId)).get()?.value ?? -1) + 1
    const id = tx.insert(employeeEmergencyContacts)
      .values({ ...checked, employeeId, sortOrder, updatedAt: change.at, updatedByName: change.by })
      .returning({ id: employeeEmergencyContacts.id }).get().id
    log(tx, employeeId, 'added', change)
    return id
  })
}

/** Saving the same values again changes nothing (and records nothing). */
function changeContact(db: Db, row: ContactRow, input: EmergencyContactInput, change: Change): void {
  const checked = checkedContact(input)
  const fields = ['name', 'relation', 'phone', 'phone2', 'note'] as const
  if (fields.every(field => row[field] === checked[field])) return
  db.transaction((tx) => {
    tx.update(employeeEmergencyContacts).set({ ...checked, updatedAt: change.at, updatedByName: change.by })
      .where(eq(employeeEmergencyContacts.id, row.id)).run()
    log(tx, row.employeeId, 'changed', change)
  })
}

function removeContact(db: Db, row: ContactRow, change: Change): void {
  db.transaction((tx) => {
    tx.delete(employeeEmergencyContacts).where(eq(employeeEmergencyContacts.id, row.id)).run()
    log(tx, row.employeeId, 'deleted', change)
  })
}

/** The ids must be exactly the employee's contacts (400 invalid_order); the same order again records nothing. */
function setOrder(db: Db, employeeId: number, ids: number[], change: Change): void {
  const current = contactsOf(db, employeeId).map(contact => contact.id)
  const existing = new Set(current)
  if (ids.length !== existing.size || new Set(ids).size !== ids.length || !ids.every(id => existing.has(id))) {
    throw new ServiceError(400, 'invalid_order')
  }
  if (ids.every((id, index) => current[index] === id)) return
  db.transaction((tx) => {
    ids.forEach((id, index) => tx.update(employeeEmergencyContacts).set({ sortOrder: index })
      .where(eq(employeeEmergencyContacts.id, id)).run())
    log(tx, employeeId, 'reordered', change)
  })
}

// Leitung and Träger (employee page): any employee of their facility.

/** The employee's contacts in call order; the employee must belong to the facility (404 employee_not_found). */
export function listEmergencyContacts(db: Db, facilityId: number, employeeId: number): EmergencyContactDto[] {
  assertEmployee(db, facilityId, employeeId)
  return contactsOf(db, employeeId)
}

/** The contact, which must belong to an employee of the facility (otherwise 404 emergency_contact_not_found). */
function loadContact(db: Db, facilityId: number, contactId: number): ContactRow {
  const row = db.select({ contact: employeeEmergencyContacts }).from(employeeEmergencyContacts)
    .innerJoin(employees, eq(employees.id, employeeEmergencyContacts.employeeId))
    .where(and(eq(employeeEmergencyContacts.id, contactId), eq(employees.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'emergency_contact_not_found')
  return row.contact
}

/** A new contact at the end of the employee's list; returns its id. */
export function addEmergencyContact(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, input: EmergencyContactInput, now: Date = new Date(),
): number {
  assertEmployee(db, facilityId, employeeId)
  return insertContact(db, employeeId, input, changeBy(db, actor, now))
}

export function updateEmergencyContact(
  db: Db, actor: SessionUser, facilityId: number, contactId: number, input: EmergencyContactInput, now: Date = new Date(),
): void {
  changeContact(db, loadContact(db, facilityId, contactId), input, changeBy(db, actor, now))
}

export function deleteEmergencyContact(db: Db, actor: SessionUser, facilityId: number, contactId: number, now: Date = new Date()): void {
  removeContact(db, loadContact(db, facilityId, contactId), changeBy(db, actor, now))
}

/** Puts the employee's contacts in the given order; the ids must be exactly the employee's contacts (400 invalid_order). */
export function reorderEmergencyContacts(
  db: Db, actor: SessionUser, facilityId: number, employeeId: number, ids: number[], now: Date = new Date(),
): void {
  assertEmployee(db, facilityId, employeeId)
  setOrder(db, employeeId, ids, changeBy(db, actor, now))
}

/** How many changes the employee page shows at most (the newest). */
export const CONTACT_LOG_LIMIT = 50

/** The changes to the employee's contacts, newest first (at most CONTACT_LOG_LIMIT; 404 employee_not_found). */
export function listEmergencyContactChanges(db: Db, facilityId: number, employeeId: number): EmergencyContactChangeDto[] {
  assertEmployee(db, facilityId, employeeId)
  return db.select({ at: employeeEmergencyContactLog.at, byName: employeeEmergencyContactLog.byName, action: employeeEmergencyContactLog.action })
    .from(employeeEmergencyContactLog).where(eq(employeeEmergencyContactLog.employeeId, employeeId))
    .orderBy(desc(employeeEmergencyContactLog.id)).limit(CONTACT_LOG_LIMIT).all()
}

// The employee themselves (own account): only their own contacts.

/** The session's own employee (403 no_employee for an account without one, e.g. the tablet or a Träger without a link). */
function ownEmployeeId(db: Db, user: SessionUser): number {
  const row = user.employeeId === null || user.role === 'terminal' ? undefined
    : db.select({ id: employees.id }).from(employees).where(eq(employees.id, user.employeeId)).get()
  if (!row) throw new ServiceError(403, 'no_employee')
  return row.id
}

/** One of the own contacts; anybody else's is 404 emergency_contact_not_found (no hint that it exists). */
function loadOwnContact(db: Db, employeeId: number, contactId: number): ContactRow {
  const row = db.select().from(employeeEmergencyContacts)
    .where(and(eq(employeeEmergencyContacts.id, contactId), eq(employeeEmergencyContacts.employeeId, employeeId))).get()
  if (!row) throw new ServiceError(404, 'emergency_contact_not_found')
  return row
}

/** The own contacts in call order, with all fields (also the note, which the tablet never shows). */
export function listMyEmergencyContacts(db: Db, user: SessionUser): EmergencyContactDto[] {
  return contactsOf(db, ownEmployeeId(db, user))
}

export function addMyEmergencyContact(db: Db, user: SessionUser, input: EmergencyContactInput, now: Date = new Date()): number {
  return insertContact(db, ownEmployeeId(db, user), input, changeBy(db, user, now))
}

export function updateMyEmergencyContact(
  db: Db, user: SessionUser, contactId: number, input: EmergencyContactInput, now: Date = new Date(),
): void {
  changeContact(db, loadOwnContact(db, ownEmployeeId(db, user), contactId), input, changeBy(db, user, now))
}

export function deleteMyEmergencyContact(db: Db, user: SessionUser, contactId: number, now: Date = new Date()): void {
  removeContact(db, loadOwnContact(db, ownEmployeeId(db, user), contactId), changeBy(db, user, now))
}

export function reorderMyEmergencyContacts(db: Db, user: SessionUser, ids: number[], now: Date = new Date()): void {
  setOrder(db, ownEmployeeId(db, user), ids, changeBy(db, user, now))
}

/**
 * The print list „Notfallkontakte aller Mitarbeiter“: the facility's employees who have not left (leftOn before today
 * counts as left, as on the staff page), in the order of the staff list, each with their contacts in call order (an
 * employee without contacts stays in the list, so the gap shows).
 */
export function listAllEmergencyContacts(db: Db, facilityId: number, today: IsoDate): EmergencyContactListRowDto[] {
  const staff = loadEmployees(db, facilityId).filter(employee => employee.leftOn === null || employee.leftOn >= today)
  if (staff.length === 0) return []
  const byEmployee = new Map<number, EmergencyContactDto[]>()
  for (const row of db.select().from(employeeEmergencyContacts)
    .where(inArray(employeeEmergencyContacts.employeeId, staff.map(employee => employee.id))).orderBy(...inOrder).all()) {
    byEmployee.set(row.employeeId, [...byEmployee.get(row.employeeId) ?? [], toDto(row)])
  }
  return staff.map(employee => ({ employeeId: employee.id, name: employee.name, contacts: byEmployee.get(employee.id) ?? [] }))
}
