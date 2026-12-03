import { and, asc, eq, gte, isNull, or } from 'drizzle-orm'
import { ageOn, childStatus, hiddenFromViewer } from '../../shared/domain/children'
import type { IsoDate } from '../../shared/domain/types'
import type { KeyEducatorBlockDto, KeyEducatorChildDto, KeyEducatorChildrenDto, KeyEducatorsDto } from '../../shared/types/api'
import type { Db } from '../db/client'
import { children, employees } from '../db/schema'
import { seesGroup, type ChildRow } from '../lib/childRecord'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { listGroups } from './groups'

const byName = (a: KeyEducatorChildDto, b: KeyEducatorChildDto) =>
  a.lastName.localeCompare(b.lastName, 'de') || a.firstName.localeCompare(b.firstName, 'de')
/** „Aktuell“: the oldest child first, as the children list by default; same birthday by name. */
const byAge = (a: KeyEducatorChildDto, b: KeyEducatorChildDto) => a.birthDate.localeCompare(b.birthDate) || byName(a, b)
/** „Kommen dazu“: by start, undated last, then by name. */
const byStart = (a: KeyEducatorChildDto, b: KeyEducatorChildDto) =>
  (a.start ?? '9999-99-99').localeCompare(b.start ?? '9999-99-99') || byName(a, b)

const empty = (): KeyEducatorChildrenDto => ({ current: [], upcoming: [] })

/**
 * The tab „Bezugserzieher“ (Kinder → Kinder), read only: the facility's children the viewer sees in the list – the
 * current ones (entered, not left) by the viewer's group access, the ones still to come (contract children with a later
 * or no entry date, Vormerkungen) also as far as the tablet's switches show them to a viewer without children.planned,
 * exactly as „Vormerkungen & Verträge“ does. Each child goes to its Bezugserzieher while the person still counts (an
 * employee of the facility who has not left, the rule of the record), else to „Ohne Bezugserzieher“ (none chosen) or
 * „Bezugserzieher nicht mehr da“ (left or changed facility). A child still to come is filtered and named by its promised
 * or wished-for group (children.groupId). Never at the tablet (403 forbidden): an overview for the own account.
 */
export function keyEducatorOverview(db: Db, viewer: ChildViewer, today: IsoDate): KeyEducatorsDto {
  if (viewer.onTablet) throw new ServiceError(403, 'forbidden')
  const { facilityId } = viewer
  const groups = listGroups(db, facilityId)
  const groupNames = new Map(groups.map(group => [group.id, group.name]))
  const staff = db.select({ id: employees.id, name: employees.name, groupId: employees.groupId }).from(employees)
    .where(and(eq(employees.facilityId, facilityId), or(isNull(employees.leftOn), gte(employees.leftOn, today))))
    .orderBy(asc(employees.sortOrder), asc(employees.name)).all()
  const blocks = new Map<number, KeyEducatorBlockDto>(staff.map(person => [person.id, {
    employeeId: person.id, name: person.name, groupName: person.groupId === null ? null : groupNames.get(person.groupId) ?? null,
    ...empty(),
  }]))
  const without = empty()
  const gone = empty()
  const shownGroups = new Set<number>()

  const toDto = (row: ChildRow, current: boolean): KeyEducatorChildDto => ({
    id: row.id, lastName: row.lastName, firstName: row.firstName, birthDate: row.birthDate, groupId: row.groupId,
    groupName: row.groupId === null ? null : groupNames.get(row.groupId) ?? null,
    age: current ? ageOn(row.birthDate, today) : null,
    start: current ? null : row.entryDate ?? row.plannedEntryDate,
    waitlist: row.admissionStatus === 'waitlist',
  })

  for (const row of db.select().from(children).where(eq(children.facilityId, facilityId)).all()) {
    const status = childStatus(row, today)
    if (status === 'archived' || !seesGroup(viewer.groups, row.groupId)) continue
    if (status === 'planned' && hiddenFromViewer(row, viewer.visibility, today)) continue
    const current = status === 'active'
    const target = row.keyEducatorId === null ? without : blocks.get(row.keyEducatorId) ?? gone
    ;(current ? target.current : target.upcoming).push(toDto(row, current))
    if (row.groupId !== null) shownGroups.add(row.groupId)
  }

  const sorted = <T extends KeyEducatorChildrenDto>(entry: T): T => {
    entry.current.sort(byAge)
    entry.upcoming.sort(byStart)
    return entry
  }
  return {
    educators: [...blocks.values()].filter(block => block.current.length + block.upcoming.length > 0).map(sorted),
    without: sorted(without),
    gone: sorted(gone),
    groups: groups.filter(group => shownGroups.has(group.id)).map(group => ({ id: group.id, name: group.name })),
  }
}
