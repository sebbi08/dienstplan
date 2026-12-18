import { and, asc, eq, isNull, max } from 'drizzle-orm'
import { parseIsoDate, todayIso } from '../../shared/domain/dates'
import { NEW_FACILITY_STARTER_KEYS } from '../../shared/domain/forms/starters'
import { can } from '../../shared/domain/permissions'
import { isGermanState, schoolCutoffOf, type GermanState } from '../../shared/domain/states'
import type { IsoDate } from '../../shared/domain/types'
import type { FacilitiesDto, FacilityDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { coverageRules, documentTypes, employees, facilities, facilityEveRules, shiftTemplates, templateCategories, users } from '../db/schema'
import { DEFAULT_DOCUMENT_TYPES, DEFAULT_TEMPLATE_CATEGORIES } from '../db/seed'
import { ServiceError } from '../lib/errors'
import { seedConsentDefaults } from './childConsents'
import { bookFreedClosureDays } from './closures'
import { seedContactCategories } from './contacts'
import { seedStarterTemplates } from './formTemplates'
import { seedHygienePlan } from './hygiene'
import { seedKnowledgeStarters } from './knowledge'
import { facilityHolidayRules } from './holidayRules'
import { seedDefaultMeals } from './meals'
import { seedRequiredDocumentTypes } from './requiredDocuments'
import { seedBuiltinRequirementTypes } from './requirements'
import { adaptStaffingToState } from './staffing'

const ordered = [asc(facilities.sortOrder), asc(facilities.id)]

const dtoColumns = {
  id: facilities.id, name: facilities.name, state: facilities.state, assumptionDay: facilities.assumptionDay, capacity: facilities.capacity,
}

function toDto(row: FacilityDto): FacilityDto {
  return { id: row.id, name: row.name, state: row.state, assumptionDay: row.assumptionDay, capacity: row.capacity }
}

/** The largest Höchstzahl Kinder of a facility (a group has at most 200 places, a facility often more). */
export const MAX_FACILITY_CAPACITY = 999

export function firstFacilityId(db: Db): number | null {
  return db.select({ id: facilities.id }).from(facilities).orderBy(...ordered).limit(1).get()?.id ?? null
}

export function facilityExists(db: Db, id: number): boolean {
  return db.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, id)).get() !== undefined
}

/** For the Träger's routes that name a facility: 404 facility_not_found when it does not exist. */
export function assertFacility(db: Db, id: number): void {
  if (!facilityExists(db, id)) throw new ServiceError(404, 'facility_not_found')
}

/**
 * A facility the user may work on by its id (routes under /api/facilities/[id]/, which name the facility themselves):
 * with the right to edit other facilities (settings.otherFacility, the Träger) any existing one (404
 * facility_not_found otherwise), everyone else only the facility they work in (403 forbidden, also for an unknown id).
 */
export function assertFacilityInReach(db: Db, user: Pick<SessionUser, 'permissions' | 'facilityId'>, id: number): void {
  if (can(user.permissions, 'settings.otherFacility')) return assertFacility(db, id)
  if (id !== user.facilityId) throw new ServiceError(403, 'forbidden')
}

/**
 * The facility a user works in, fresh from the database:
 * Leitung and tablet their own, the Träger the active selection (or the first facility), Gruppenleitung and Mitarbeiter
 * that of the employee.
 */
export function resolveFacilityId(db: Db, user: typeof users.$inferSelect): number | null {
  switch (user.role) {
    case 'admin':
    case 'terminal':
      return user.facilityId
    case 'provider':
      return user.facilityId !== null && facilityExists(db, user.facilityId) ? user.facilityId : firstFacilityId(db)
    case 'group_lead':
    case 'observer':
      if (user.employeeId === null) return null
      return db.select({ facilityId: employees.facilityId }).from(employees)
        .where(eq(employees.id, user.employeeId)).get()?.facilityId ?? null
  }
}

/** Whoever manages the facilities (the Träger) sees every facility, everyone else only their own. */
export function listFacilities(db: Db, viewer: SessionUser): FacilitiesDto {
  const query = db.select(dtoColumns).from(facilities)
  const rows = can(viewer.permissions, 'facilities.manage')
    ? query.orderBy(...ordered).all()
    : viewer.facilityId === null ? [] : query.where(eq(facilities.id, viewer.facilityId)).all()
  return { facilities: rows.map(toDto), activeId: viewer.facilityId }
}

/** Trimmed, non-empty name that no other facility uses (compared case-insensitively, umlauts included). */
function checkedName(db: Db, name: string, exceptId: number | null = null): string {
  const trimmed = name.trim()
  if (!trimmed) throw new ServiceError(400, 'facility_name_required')
  // In JS, not SQLite's lower(), which only folds ASCII letters (Ä ≠ ä).
  const folded = (value: string) => value.trim().toLocaleLowerCase('de')
  const clash = db.select({ id: facilities.id, name: facilities.name }).from(facilities).all()
    .some(row => row.id !== exceptId && folded(row.name) === folded(trimmed))
  if (clash) throw new ServiceError(409, 'facility_name_taken')
  return trimmed
}

/** The state code, or 400 state_invalid. */
function assertState(state: string): asserts state is GermanState {
  if (!isGermanState(state)) throw new ServiceError(400, 'state_invalid')
}

/**
 * A new facility starts empty, apart from a copy of the first facility's shift templates and coverage rules, the
 * built-in kinds of mandatory appointments (with their defaults, not the first facility's names and intervals),
 * the default document types, the default meals (Snack 9:30, Mittagessen 12:00 since always), the default print template
 * categories and, of the starter form templates, only the accident reports. It works under the TVöD SuE from the year it is created (24 and 31 December paid free from then on).
 */
export function createFacility(db: Db, name: string, state: GermanState = 'BW', today: IsoDate = todayIso()): FacilityDto {
  const checked = checkedName(db, name)
  assertState(state)
  const cutoff = schoolCutoffOf(state)
  return db.transaction((tx) => {
    const source = firstFacilityId(tx)
    const sortOrder = (tx.select({ value: max(facilities.sortOrder) }).from(facilities).get()?.value ?? -1) + 1
    const facility = tx.insert(facilities).values({
      name: checked, sortOrder, state, schoolCutoffMonth: cutoff.month, schoolCutoffDay: cutoff.day, schoolAgeYears: cutoff.ageYears,
    }).returning().get()
    // 24 and 31 December: a whole leave day before, paid free (TVöD SuE, the default) from the year of creation.
    tx.insert(facilityEveRules).values([
      { facilityId: facility.id, fromYear: 0, mode: 'whole' },
      { facilityId: facility.id, fromYear: parseIsoDate(today).year, mode: 'paid' },
    ]).run()
    seedBuiltinRequirementTypes(tx, facility.id)
    seedRequiredDocumentTypes(tx, facility.id)
    seedDefaultMeals(tx, facility.id)
    if (source !== null) {
      const templates = tx.select().from(shiftTemplates).where(eq(shiftTemplates.facilityId, source))
        .orderBy(asc(shiftTemplates.id)).all()
      if (templates.length > 0) {
        tx.insert(shiftTemplates).values(templates.map(({ id: _id, ...template }) => ({ ...template, facilityId: facility.id }))).run()
      }
      // Group rules belong to the first facility's groups; only the facility-wide rules are copied.
      const rules = tx.select().from(coverageRules).where(and(eq(coverageRules.facilityId, source), isNull(coverageRules.groupId)))
        .orderBy(asc(coverageRules.id)).all()
      if (rules.length > 0) {
        tx.insert(coverageRules).values(rules.map(({ id: _id, ...rule }) => ({ ...rule, facilityId: facility.id }))).run()
      }
    }
    tx.insert(documentTypes).values(DEFAULT_DOCUMENT_TYPES.map(type => ({ ...type, facilityId: facility.id }))).run()
    // The print template categories as the facility's own copies (to rename, reorder or delete).
    tx.insert(templateCategories).values(DEFAULT_TEMPLATE_CATEGORIES.map((name, sortOrder) => ({
      facilityId: facility.id, name, sortOrder,
    }))).run()
    // The address book's example categories as the facility's own copies.
    seedContactCategories(tx, facility.id)
    // „Wissen“: the example categories with the starter links (recorded, so deleted ones do not come back).
    seedKnowledgeStarters(tx, facility.id)
    // The Hygieneplan of the paper form (Gruppe, Küche) as the facility's own Bereiche and tasks.
    seedHygienePlan(tx, facility.id)
    // The consent questions and the overview tabs as the facility's own (to change, hide, add).
    seedConsentDefaults(tx, facility.id)
    // Only the accident report starters; the others are recorded as given, so they do not arrive later either.
    seedStarterTemplates(tx, facility.id, new Date(), undefined, NEW_FACILITY_STARTER_KEYS)
    return toDto(facility)
  })
}

/**
 * The facility's name, state and Bavaria flag. The school cutoff and the automatic leaving are never touched here.
 * When the state or the flag changes, the facility's closures are booked on the days that are no holidays any more
 * (see bookFreedClosureDays), in the same transaction. A new state keeps only the staffing overrides that fit its preset
 * and clears group types it does not know (see adaptStaffingToState).
 */
export function updateFacility(
  db: Db, actor: SessionUser, id: number, input: { name: string; state: GermanState; assumptionDay: boolean }, now: Date = new Date(),
): void {
  const before = facilityHolidayRules(db, id)
  assertState(input.state)
  const checked = checkedName(db, input.name, id)
  db.transaction((tx) => {
    tx.update(facilities).set({ name: checked, state: input.state, assumptionDay: input.assumptionDay }).where(eq(facilities.id, id)).run()
    if (before.state !== input.state || before.assumptionDay !== input.assumptionDay) {
      bookFreedClosureDays(tx, actor, id, before, now)
    }
    if (before.state !== input.state) adaptStaffingToState(tx, actor, id, input.state, now)
  })
}

/**
 * The Träger sets the facility's Höchstzahl Kinder (e.g. from the Betriebserlaubnis): a whole number from 1 to 999, null
 * for none (400 invalid_facility_capacity). It may be lower than the places of the groups together. Only the Träger
 * (403 forbidden); 404 facility_not_found.
 */
export function setFacilityCapacity(db: Db, actor: SessionUser, id: number, capacity: number | null): void {
  if (!can(actor.permissions, 'facilities.manage')) throw new ServiceError(403, 'forbidden')
  assertFacility(db, id)
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_FACILITY_CAPACITY)) {
    throw new ServiceError(400, 'invalid_facility_capacity')
  }
  db.update(facilities).set({ capacity }).where(eq(facilities.id, id)).run()
}

/** The facility's Höchstzahl Kinder (null = not set). */
export function facilityCapacity(db: Db, id: number): number | null {
  return db.select({ capacity: facilities.capacity }).from(facilities).where(eq(facilities.id, id)).get()?.capacity ?? null
}

/** Stores the facility the Träger works in (only the Träger switches; everyone else has a fixed facility). */
export function setActiveFacility(db: Db, user: SessionUser, facilityId: number): void {
  if (!can(user.permissions, 'facilities.manage')) throw new ServiceError(403, 'forbidden')
  if (!facilityExists(db, facilityId)) throw new ServiceError(404, 'facility_not_found')
  db.update(users).set({ facilityId }).where(eq(users.id, user.id)).run()
}
