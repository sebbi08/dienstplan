import { and, asc, eq } from 'drizzle-orm'
import { can, type PermissionKey } from '../../shared/domain/permissions'
import {
  isStaffListColumnKey, mayViewColumn, SPRINGER_GROUP, staffListCsv, staffListFileName, staffListTable, type StaffListColumnKey,
  type StaffListDefinition, type StaffListSource,
} from '../../shared/domain/staffLists'
import type { IsoDate } from '../../shared/domain/types'
import type { SessionUser, StaffListDto, StaffListSummaryDto, StaffListViewDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employeeHours, employees, facilities, groups, staffLists } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { actorName } from './formTemplates'

/**
 * Mitarbeitende → „Listen“ (shared/domain/staffLists.ts): the facility's saved lists, seen and kept by everyone with the
 * tab (employees.view) in that facility. A list holds only its definition; opening, printing and the Excel file read
 * the data of that moment and build the table per viewer – columns of a personnel file category the viewer may not see
 * come as „—“ only, whatever the saved list holds. Another facility's list is 404 staff_list_not_found.
 */

/** Who acts: the account with its permissions (the columns it may add and see). */
export type StaffListActor = Pick<SessionUser, 'username' | 'employeeId' | 'permissions'>

type Row = typeof staffLists.$inferSelect

const toDto = (row: Row): StaffListDto => ({
  id: row.id, name: row.name, columns: row.columns, audience: row.audience, groupIds: row.groupIds, employeeIds: row.employeeIds,
  withLeft: row.withLeft, sort: row.sort, updatedAt: row.updatedAt, updatedBy: row.updatedBy,
})

function loadList(db: Db, facilityId: number, id: number): Row {
  const row = db.select().from(staffLists).where(and(eq(staffLists.id, id), eq(staffLists.facilityId, facilityId))).get()
  if (!row) throw new ServiceError(404, 'staff_list_not_found')
  // A column key the catalogue no longer knows is left out (as staffListTable does).
  return { ...row, columns: knownColumns(row.columns) }
}

const canOf = (permissions: ReadonlySet<PermissionKey>) => (key: PermissionKey) => can(permissions, key)
const knownColumns = (columns: readonly string[]): StaffListColumnKey[] => columns.filter(isStaffListColumnKey)

/** The facility's lists by name, with how many of their columns the viewer may not see. */
export function listStaffLists(db: Db, facilityId: number, permissions: ReadonlySet<PermissionKey>): StaffListSummaryDto[] {
  return db.select().from(staffLists).where(eq(staffLists.facilityId, facilityId)).all()
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }) || a.id - b.id)
    .map(row => ({
      id: row.id, name: row.name, columnCount: knownColumns(row.columns).length,
      hiddenCount: knownColumns(row.columns).filter(key => !mayViewColumn(key, canOf(permissions))).length,
      audience: row.audience, updatedAt: row.updatedAt, updatedBy: row.updatedBy,
    }))
}

/**
 * The definition checked: a name (400 staff_list_name_required), at least one column (400 staff_list_columns_required;
 * doubles dropped), and for „nur Gruppen …“ / „einzelne Personen“ at least one choice (400 staff_list_groups_required,
 * staff_list_persons_required) – only the facility's groups (0 = Springer) and persons are kept, the choices of the other
 * mode are dropped. A column the actor may not see in the personnel file may only stay where it was already (`kept`, the
 * stored list's columns), never be added (403 forbidden).
 */
function checkedDefinition(
  db: Db, facilityId: number, actor: StaffListActor, input: StaffListDefinition, kept: readonly string[] = [],
): StaffListDefinition {
  const name = input.name.trim()
  if (!name) throw new ServiceError(400, 'staff_list_name_required')
  const columns = [...new Set(input.columns)]
  if (columns.length === 0) throw new ServiceError(400, 'staff_list_columns_required')
  if (columns.some(key => !mayViewColumn(key, canOf(actor.permissions)) && !kept.includes(key))) throw new ServiceError(403, 'forbidden')
  const facilityGroups = new Set(db.select({ id: groups.id }).from(groups).where(eq(groups.facilityId, facilityId)).all().map(row => row.id))
  const facilityStaff = new Set(db.select({ id: employees.id }).from(employees).where(eq(employees.facilityId, facilityId)).all().map(row => row.id))
  const groupIds = input.audience === 'groups'
    ? [...new Set(input.groupIds)].filter(id => id === SPRINGER_GROUP || facilityGroups.has(id))
    : []
  const employeeIds = input.audience === 'persons' ? [...new Set(input.employeeIds)].filter(id => facilityStaff.has(id)) : []
  if (input.audience === 'groups' && groupIds.length === 0) throw new ServiceError(400, 'staff_list_groups_required')
  if (input.audience === 'persons' && employeeIds.length === 0) throw new ServiceError(400, 'staff_list_persons_required')
  return { name, columns, audience: input.audience, groupIds, employeeIds, withLeft: input.withLeft, sort: input.sort }
}

/** Saves a new list of the facility („Neue Liste“, also „Kopieren“: the copy is a new list); answers its id. */
export function createStaffList(db: Db, facilityId: number, actor: StaffListActor, input: StaffListDefinition, now: Date = new Date()): number {
  const definition = checkedDefinition(db, facilityId, actor, input)
  const at = now.toISOString()
  return db.insert(staffLists).values({
    facilityId, ...definition, createdAt: at, updatedAt: at, updatedBy: actorName(db, actor as SessionUser),
  }).returning({ id: staffLists.id }).get().id
}

/** Changes a list of the facility (columns the actor may not see may stay, see checkedDefinition). */
export function updateStaffList(
  db: Db, facilityId: number, actor: StaffListActor, id: number, input: StaffListDefinition, now: Date = new Date(),
): void {
  const row = loadList(db, facilityId, id)
  const definition = checkedDefinition(db, facilityId, actor, input, row.columns)
  db.update(staffLists).set({ ...definition, updatedAt: now.toISOString(), updatedBy: actorName(db, actor as SessionUser) })
    .where(eq(staffLists.id, id)).run()
}

export function deleteStaffList(db: Db, facilityId: number, id: number): void {
  loadList(db, facilityId, id)
  db.delete(staffLists).where(eq(staffLists.id, id)).run()
}

/**
 * Every employee of the facility as a list reads them (all fields; staffListTable decides per viewer what is shown):
 * the group's name, the facility's name and the weekly hours valid `today` (else the first ones).
 */
export function staffListSources(db: Db, facilityId: number, today: IsoDate): StaffListSource[] {
  const facilityName = db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId)).get()?.name ?? ''
  const groupNames = new Map(db.select({ id: groups.id, name: groups.name }).from(groups).where(eq(groups.facilityId, facilityId)).all()
    .map(row => [row.id, row.name]))
  const hours = db.select({ employeeId: employeeHours.employeeId, weeklyMinutes: employeeHours.weeklyMinutes, validFrom: employeeHours.validFrom })
    .from(employeeHours).innerJoin(employees, eq(employees.id, employeeHours.employeeId))
    .where(eq(employees.facilityId, facilityId)).orderBy(asc(employeeHours.validFrom)).all()
  const weeklyMinutesOf = (employeeId: number): number | null => {
    const own = hours.filter(row => row.employeeId === employeeId)
    return (own.filter(row => row.validFrom <= today).at(-1) ?? own[0])?.weeklyMinutes ?? null
  }
  return db.select().from(employees).where(eq(employees.facilityId, facilityId)).orderBy(asc(employees.sortOrder), asc(employees.id)).all()
    .map(row => ({
      id: row.id, name: row.name, shortName: row.shortName, firstName: row.firstName, lastName: row.lastName, gender: row.gender,
      birthday: row.birthday, birthYear: row.birthYear, street: row.street, postalCode: row.postalCode, city: row.city,
      phone: row.phone, email: row.email, groupId: row.groupId,
      // Without groups in the facility the column stays empty (the staff page does not speak of „Springer“ then).
      groupName: groupNames.size === 0 ? '' : row.groupId === null ? null : groupNames.get(row.groupId) ?? null,
      facilityName, qualification: row.qualification, weeklyMinutes: weeklyMinutesOf(row.id), leftOn: row.leftOn,
      jobKey: row.jobKey, jobOther: row.jobOther, employedSince: row.employedSince, personnelNumber: row.personnelNumber,
      payGroup: row.payGroup, payLevel: row.payLevel, fixedTermUntil: row.fixedTermUntil, probationUntil: row.probationUntil,
      nationality: row.nationality, disability: row.disability, disabilityDegree: row.disabilityDegree,
      disabilityEqual: row.disabilityEqual, disabilityUntil: row.disabilityUntil,
    }))
}

/** A list opened: its definition and the table of `today` for this viewer (only the columns they may see filled). */
export function viewStaffList(db: Db, facilityId: number, viewer: StaffListActor, id: number, today: IsoDate): StaffListViewDto {
  const list = toDto(loadList(db, facilityId, id))
  return {
    list,
    table: staffListTable(staffListSources(db, facilityId, today), list, canOf(viewer.permissions), today),
    viewerName: actorName(db, viewer as SessionUser),
  }
}

/** „Excel-Datei“: the table as the viewer sees it, as semicolon CSV (staffListCsv). */
export function staffListExcel(db: Db, facilityId: number, viewer: StaffListActor, id: number, today: IsoDate): { filename: string; body: string } {
  const view = viewStaffList(db, facilityId, viewer, id, today)
  return {
    filename: staffListFileName(view.list.name, today),
    body: staffListCsv({ name: view.list.name, table: view.table, today, by: view.viewerName }),
  }
}
