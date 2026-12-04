import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import {
  closureLinkOf, eventDayCount, eventLastDay, eventVisibleTo, MAX_EVENT_DAYS, mayChangeEvent, PUBLIC_AUDIENCE, seesAllEvents, shownEmployeeIds,
  TABLET_AUDIENCE,
  type EventAudience, type EventVisibility,
} from '../../shared/domain/calendarEvents'
import { groupLeaveRanges } from '../../shared/domain/leave'
import { dateRange, isWeekend, todayIso } from '../../shared/domain/dates'
import { mayChangeTrainingEvent, trainingBreakError } from '../../shared/domain/eventTraining'
import { isHolidayIn } from '../../shared/domain/holidays'
import { countsAsSick, spanCovers } from '../../shared/domain/longAbsence'
import { isPrivateCode } from '../../shared/domain/maternity'
import { can } from '../../shared/domain/permissions'
import { isEventRequirementKind } from '../../shared/domain/requirements'
import { isEmployedInRange, isEmployedOn, isWorkday } from '../../shared/domain/targets'
import type { CodeKey, IsoDate, Minutes } from '../../shared/domain/types'
import type {
  CalendarEventAudienceDto, CalendarEventDto, CalendarEventTrainingDto, CalendarKind, EventTrainingResultDto, SessionUser, SickYearRowDto,
  YearCalendarDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  calendarEventEmployees, calendarEventGroups, calendarEvents, closures, employeeRequirements, employees, entries, eventTrainingDays,
  groups, requirementTypes,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { autoEventsFor } from './autoEvents'
import { isMonthReleased } from './changeLog'
import { followConfirmedEvent } from './eventRequirements'
import { hasTrainingEntries, neverPlannedTraining, removedTrainingDays, syncEventTraining } from './eventTraining'
import { listGroups } from './groups'
import { facilityHolidayRules } from './holidayRules'
import { absenceSpansOf, contractWorkday, sickDatesWithLongAbsences } from './longAbsence'
import { fullParentalLeaveDates, parentalLeaveLabel } from './parentalLeave'
import { type EmployeeRecord, loadCodes, loadEmployees, loadEntries } from './queries'

type ParentalLeaveLabel = 'parental_leave' | 'absent'

/**
 * Calendar colour group of each absence code; codes not listed (sonstiges, VZ, Büro) are not shown. „Kind krank“ shows as
 * Krank, Mutterschutz and Beschäftigungsverbot as one kind (MuSchG).
 */
const KIND_OF_CODE: Partial<Record<CodeKey, CalendarKind>> = {
  sick: 'sick', child_sick: 'sick', maternity: 'maternity', employment_ban: 'maternity', vacation: 'vacation', overtime_off: 'overtime_off', special_leave: 'special_leave', training: 'training',
  school: 'training', holiday: 'closed', closure_day: 'closed',
}
/** When a day has several codes, the first kind in this list wins. */
const KIND_PRIORITY: CalendarKind[] = ['sick', 'maternity', 'absent', 'vacation', 'overtime_off', 'special_leave', 'training', 'closed']
/** Absences the admin enters by clicking a calendar day (written to the plan). */
const ABSENCE_KEYS: CodeKey[] = [
  'vacation', 'overtime_off', 'special_leave', 'sick', 'child_sick', 'maternity', 'employment_ban', 'training', 'school',
]
/** Health data the staff calendar shows only of the viewer themselves: Krank, Kind krank, Mutterschutz, Beschäftigungsverbot. */
const HEALTH_KEYS: CodeKey[] = ['sick', 'child_sick', 'maternity', 'employment_ban']

const yearBounds = (year: number) => ({ from: `${year}-01-01`, to: `${year}-12-31` })

function staffOfYear(db: Db, facilityId: number, year: number) {
  const { from, to } = yearBounds(year)
  return loadEmployees(db, facilityId).filter(employee => isEmployedInRange(employee.info, from, to))
}

/**
 * Sick periods (Mon–Fri without holidays, bridging weekends) and the number of sick workdays per employee of the
 * facility: the „Krank“ entries and the days of a long absence Langzeitkrank or Kur/Reha up to today (each working day,
 * counted exactly as a „Krank“ entry, sickDatesWithLongAbsences; a day with both counts once).
 */
export function getSickYear(db: Db, facilityId: number, year: number, today: IsoDate = todayIso()): SickYearRowDto[] {
  const { from, to } = yearBounds(year)
  const sickDates = loadEntries(db, { from, to, codeKey: 'sick', homeFacilityId: facilityId })
  return staffOfYear(db, facilityId, year).map((employee) => {
    const ranges = groupLeaveRanges(
      sickDatesWithLongAbsences(
        employee, sickDates.filter(entry => entry.employeeId === employee.id).map(entry => entry.date), from, to < today ? to : today,
      ),
      date => isWorkday(employee.info, date),
    )
    return { employeeId: employee.id, name: employee.name, total: ranges.reduce((sum, range) => sum + range.days, 0), ranges }
  })
}

/**
 * The year calendar as employees see it (read-only): everyone's leave, special leave, training and school, closures
 * and holidays, but sick days only of the viewer themselves (health data), and only the appointments meant for the
 * viewer (`audience`; by default as the employee `viewerEmployeeId` in their home group, see eventAudienceOf).
 */
export function getStaffYearCalendar(
  db: Db, facilityId: number, year: number, viewerEmployeeId: number | null, parentalLeaveLabel: ParentalLeaveLabel = 'absent',
  audience: EventAudience = staffAudience(db, viewerEmployeeId),
): YearCalendarDto {
  const calendar = getYearCalendar(db, facilityId, year, { sickOnlyOf: viewerEmployeeId, parentalLeaveLabel, eventAudience: audience })
  return { ...calendar, otherEntries: {}, absenceCodes: [] }
}

/** The staff year calendar of the viewer's own employee's (home) facility. */
export function getMyYearCalendar(db: Db, viewer: SessionUser, year: number): YearCalendarDto {
  const employee = viewer.employeeId === null
    ? undefined
    : db.select({ id: employees.id, facilityId: employees.facilityId }).from(employees).where(eq(employees.id, viewer.employeeId)).get()
  if (!employee) throw new ServiceError(403, 'no_employee')
  return getStaffYearCalendar(
    db, employee.facilityId, year, employee.id, parentalLeaveLabel(db, viewer, employee.facilityId), eventAudienceOf(db, viewer),
  )
}

/**
 * The calendar rows sorted by home group: the facility's groups in their order, people without a group last; within a
 * group the staff order stays. Also the groups that have people in it, for the legend.
 */
function groupedRows(db: Db, facilityId: number, staff: EmployeeRecord[]) {
  const facilityGroups = listGroups(db, facilityId)
  const position = new Map(facilityGroups.map((group, index) => [group.id, index]))
  const rank = (groupId: number | null) => (groupId === null ? undefined : position.get(groupId)) ?? facilityGroups.length
  const rows = staff
    .map(employee => ({ employee, rank: rank(employee.groupId) }))
    .sort((a, b) => a.rank - b.rank) // stable: the staff order within a group
    .map(({ employee, rank }) => {
      const group = facilityGroups[rank]
      return { id: employee.id, name: employee.name, groupId: group?.id ?? null, color: group?.color ?? null }
    })
  const present = new Set(rows.map(row => row.groupId))
  const groups = facilityGroups.filter(group => present.has(group.id))
    .map(group => ({ id: group.id, name: group.name, color: group.color }))
  return { rows, groups }
}

/**
 * The facility's year calendar. With `sickOnlyOf` set, sick days of all other employees are left out (as if not entered).
 * `showsProtected` false (a viewer without employees.sickness): Krank, Kind krank, Mutterschutz and Beschäftigungsverbot
 * show alike as „abwesend“ and are not offered for entering. The working days of a full Elternzeit (no stored entry) show
 * as `parentalLeaveLabel` („Elternzeit“, default, or „abwesend“ as in the plan; the viewer's own – `sickOnlyOf` – always
 * „Elternzeit“) where no entry says otherwise, and are no free days. The appointments touching the year are those
 * `eventAudience` may see (by default only „Alle“ and „Für alle sichtbar“).
 */
export function getYearCalendar(
  db: Db, facilityId: number, year: number,
  options: {
    sickOnlyOf?: number | null; showsProtected?: boolean; parentalLeaveLabel?: ParentalLeaveLabel
    /** The viewer the label follows (parentalLeaveLabel), instead of a fixed `parentalLeaveLabel`. */
    parentalLeaveViewer?: Pick<SessionUser, 'role' | 'permissions'>
    /** Whose appointments: eventAudienceOf the viewer (default: only those for „Alle“ and „Für alle sichtbar“). */
    eventAudience?: EventAudience
  } = {},
): YearCalendarDto {
  const leaveLabel = options.parentalLeaveViewer ? parentalLeaveLabel(db, options.parentalLeaveViewer, facilityId) : options.parentalLeaveLabel
  const showsProtected = options.showsProtected ?? true
  const staff = staffOfYear(db, facilityId, year)
  const days: Record<number, Record<IsoDate, CalendarKind>> = Object.fromEntries(staff.map(employee => [employee.id, {}]))
  const otherSets = new Map(staff.map(employee => [employee.id, new Set<IsoDate>()]))
  const hideSick = 'sickOnlyOf' in options
  for (const entry of loadEntries(db, { ...yearBounds(year), homeFacilityId: facilityId })) {
    if (hideSick && entry.codeKey && HEALTH_KEYS.includes(entry.codeKey) && entry.employeeId !== options.sickOnlyOf) continue
    // Plan entries an absence would replace (shifts, VZ, Feiertag …): the calendar asks before overwriting them.
    if (!entry.codeKey || !ABSENCE_KEYS.includes(entry.codeKey)) otherSets.get(entry.employeeId)?.add(entry.date)
    const kind = entry.codeKey ? (!showsProtected && isPrivateCode(entry.codeKey) ? 'absent' : KIND_OF_CODE[entry.codeKey]) : undefined
    const row = days[entry.employeeId]
    if (!kind || !row) continue
    const current = row[entry.date]
    if (!current || KIND_PRIORITY.indexOf(kind) < KIND_PRIORITY.indexOf(current)) row[entry.date] = kind
  }
  const leaveDays = new Map(staff.map(employee => [employee.id, new Set(fullParentalLeaveDates(employee.info, `${year}-01-01`, `${year}-12-31`))]))
  for (const employee of staff) {
    const kind: CalendarKind = employee.id === options.sickOnlyOf ? 'parental_leave' : leaveLabel ?? 'parental_leave'
    for (const date of leaveDays.get(employee.id)!) days[employee.id]![date] ??= kind
  }
  // An entered long absence on the person's working days where no entry says otherwise: Langzeitkrank and Kur/Reha as
  // Krank for viewers of the health data and for the person themselves, everybody else (and Sonstiges) „abwesend“.
  const absenceDays = new Map(staff.map(employee => [employee.id, new Set<IsoDate>()]))
  const spans = absenceSpansOf(db, staff)
  for (const employee of staff) {
    const own = (spans.get(employee.id) ?? []).filter(span => span.source === 'entry')
    if (own.length === 0) continue
    const sees = hideSick ? employee.id === options.sickOnlyOf : showsProtected
    for (const date of dateRange(`${year}-01-01`, `${year}-12-31`)) {
      const span = own.find(item => spanCovers(item, date))
      if (!span || !isEmployedOn(employee.info, date) || !contractWorkday(employee.info, date)) continue
      absenceDays.get(employee.id)!.add(date)
      // Over Urlaub (and a closure booked before the absence) the absence wins, as „Krank“ would: no leave is used there.
      const kind: CalendarKind = sees && countsAsSick(span.reason) ? 'sick' : 'absent'
      const current = days[employee.id]![date]
      if (!current || KIND_PRIORITY.indexOf(kind) < KIND_PRIORITY.indexOf(current)) days[employee.id]![date] = kind
    }
  }
  const { rows, groups } = groupedRows(db, facilityId, staff)
  return {
    year,
    holidays: facilityHolidayRules(db, facilityId),
    employees: rows,
    groups,
    days,
    otherEntries: Object.fromEntries([...otherSets].map(([id, set]) => [id, [...set].sort()])),
    // Mon–Fri (no holiday of the person's home facility) on which a part-timer does not work: shown like weekends,
    // skipped when entering absences.
    freeDays: Object.fromEntries(staff.map(employee => [employee.id, dateRange(`${year}-01-01`, `${year}-12-31`)
      .filter(date => !isWeekend(date) && !isHolidayIn(date, employee.info.holidays) && isEmployedOn(employee.info, date) && !isWorkday(employee.info, date)
        && !leaveDays.get(employee.id)!.has(date) && !absenceDays.get(employee.id)!.has(date))])),
    absenceCodes: loadCodes(db).filter(code => ABSENCE_KEYS.includes(code.key) && (showsProtected || !isPrivateCode(code.key))),
    events: loadCalendarEvents(db, facilityId, `${year}-01-01`, `${year}-12-31`, options.eventAudience ?? PUBLIC_AUDIENCE),
    // Anonymous (no child names), so the staff calendar keeps them all.
    autoEvents: Object.fromEntries(autoEventsFor(db, facilityId, `${year}-01-01`, `${year}-12-31`)),
  }
}

// --- appointments („Termine“) ---------------------------------------------------------------------------------

const eventColumns = {
  id: calendarEvents.id, date: calendarEvents.date, endDate: calendarEvents.endDate, start: calendarEvents.start,
  end: calendarEvents.end, title: calendarEvents.title, visibility: calendarEvents.visibility, visibleToAll: calendarEvents.visibleToAll,
  onTablet: calendarEvents.onTablet,
}

/** The „Pflichttermin“ of an appointment row: its kind, the kind's name, the confirmation, „im Dienstplan eintragen“. */
const requirementColumns = {
  requirementTypeId: calendarEvents.requirementTypeId, requirementName: requirementTypes.name,
  attendanceConfirmedAt: calendarEvents.attendanceConfirmedAt, planTraining: calendarEvents.planTraining,
  trainingFullCredit: calendarEvents.trainingFullCredit, trainingBreakStart: calendarEvents.trainingBreakStart,
  trainingBreakEnd: calendarEvents.trainingBreakEnd,
}

interface RequirementColumns {
  requirementTypeId: number | null; requirementName: string | null; attendanceConfirmedAt: string | null
  planTraining: boolean; trainingFullCredit: boolean; trainingBreakStart: Minutes | null; trainingBreakEnd: Minutes | null
}

/**
 * The DTO's `requirement`: only on a Pflichttermin; the confirmation only for an audience that sees all. `training` only
 * on a Pflichttermin whose Fortbildung goes into the plan; its days removed by hand (`removed`) only for an audience that
 * sees all, and only when there are some.
 */
function withRequirement<T extends object>(
  event: T, row: RequirementColumns, seesAll: boolean, removed: CalendarEventTrainingDto['removed'] = [],
): T & Pick<CalendarEventDto, 'requirement' | 'training'> {
  if (row.requirementTypeId === null || row.requirementName === null) return event
  const training: CalendarEventTrainingDto = {
    fullCredit: row.trainingFullCredit, breakStart: row.trainingBreakStart, breakEnd: row.trainingBreakEnd,
    ...(seesAll && removed?.length ? { removed } : {}),
  }
  return {
    ...event,
    requirement: { typeId: row.requirementTypeId, typeName: row.requirementName, confirmedAt: seesAll ? row.attendanceConfirmedAt : null },
    ...(row.planTraining ? { training } : {}),
  }
}

/**
 * How the viewer sees the facility's appointments: Träger, Leitung and whoever manages the calendar (calendar.edit) every
 * one; anybody else as their employee in the employee's home group (eventVisibleTo). The tablet (also unlocked: it
 * reads the plan as the tablet, see planReader) and an account without employee see only „Alle“ (and „Für alle
 * sichtbar“); the tablet only those with „Auch am Tablet“ on (TABLET_AUDIENCE).
 */
export function eventAudienceOf(db: Db, viewer: Pick<SessionUser, 'role' | 'permissions' | 'employeeId'>): EventAudience {
  if (viewer.role === 'terminal') return TABLET_AUDIENCE
  if (seesAllEvents(viewer.role, can(viewer.permissions, 'calendar.edit'))) {
    return { seesAll: true, employeeId: viewer.employeeId, groupId: null }
  }
  return staffAudience(db, viewer.employeeId)
}

/**
 * The appointments of a printout (plan, year calendar): printouts get hung up, so only „Alle“ (and „Für alle sichtbar“)
 * – for every viewer – unless the viewer sees all appointments and asks for the internal ones too (`internal`, „Interne
 * Termine mitdrucken“).
 */
export function eventAudienceForPrint(
  db: Db, viewer: Pick<SessionUser, 'role' | 'permissions' | 'employeeId'>, internal: boolean,
): EventAudience {
  const audience = eventAudienceOf(db, viewer)
  return internal && audience.seesAll ? audience : PUBLIC_AUDIENCE
}

/** The appointments the viewer gets from a plan or calendar route: the print view's when it asks with `?print=1`. */
export function eventAudienceFor(
  db: Db, viewer: Pick<SessionUser, 'role' | 'permissions' | 'employeeId'>, view: { print: boolean; internal: boolean },
): EventAudience {
  return view.print ? eventAudienceForPrint(db, viewer, view.internal) : eventAudienceOf(db, viewer)
}

/** An employee's view (null = none: only „Alle“ and „Für alle sichtbar“): their own appointments and those of their home group. */
export function staffAudience(db: Db, employeeId: number | null): EventAudience {
  const employee = employeeId === null
    ? undefined
    : db.select({ groupId: employees.groupId }).from(employees).where(eq(employees.id, employeeId)).get()
  return employee ? { seesAll: false, employeeId, groupId: employee.groupId } : PUBLIC_AUDIENCE
}

/**
 * The facility's appointments touching from–to (also those that start before or end after), by first day, time and
 * id, with their chosen groups and employees. Only what `audience` may see; the lists only for an audience that sees
 * all (the others get them empty: whom else an appointment is for is none of their business) – except the people of an
 * appointment „Für alle sichtbar“ (everybody sees it in their rows) and the viewer themselves (shownEmployeeIds).
 */
export function loadCalendarEvents(db: Db, facilityId: number, from: IsoDate, to: IsoDate, audience: EventAudience): CalendarEventDto[] {
  const rows = db.select({ ...eventColumns, ...requirementColumns, closureId: closures.id, closureLabel: closures.label }).from(calendarEvents)
    .leftJoin(requirementTypes, eq(requirementTypes.id, calendarEvents.requirementTypeId))
    .leftJoin(closures, eq(closures.id, calendarEvents.closureId))
    .where(and(
      eq(calendarEvents.facilityId, facilityId), lte(calendarEvents.date, to),
      gte(sql`coalesce(${calendarEvents.endDate}, ${calendarEvents.date})`, from),
    ))
    .orderBy(asc(calendarEvents.date), asc(calendarEvents.start), asc(calendarEvents.id)).all()
  if (rows.length === 0) return []
  const ids = rows.map(row => row.id)
  const groupsOf = new Map<number, number[]>()
  for (const row of db.select().from(calendarEventGroups).where(inArray(calendarEventGroups.eventId, ids)).orderBy(asc(calendarEventGroups.groupId)).all()) {
    groupsOf.set(row.eventId, [...(groupsOf.get(row.eventId) ?? []), row.groupId])
  }
  const employeesOf = new Map<number, number[]>()
  for (const row of db.select().from(calendarEventEmployees).where(inArray(calendarEventEmployees.eventId, ids)).orderBy(asc(calendarEventEmployees.employeeId)).all()) {
    employeesOf.set(row.eventId, [...(employeesOf.get(row.eventId) ?? []), row.employeeId])
  }
  return rows
    .map(({
      requirementTypeId, requirementName, attendanceConfirmedAt, planTraining, trainingFullCredit, trainingBreakStart, trainingBreakEnd,
      closureId, closureLabel, ...row
    }) => ({
      event: {
        ...row, groupIds: groupsOf.get(row.id) ?? [], employeeIds: employeesOf.get(row.id) ?? [],
        // The Pflichttermin of a Schließzeit: changed and deleted only there (closureRequirement.ts).
        ...(closureLabel !== null && closureLinkOf({ closureId, requirementTypeId, visibility: row.visibility }) !== null
          ? { closure: { id: closureId!, label: closureLabel } }
          : {}),
      },
      requirement: {
        requirementTypeId, requirementName, attendanceConfirmedAt, planTraining, trainingFullCredit, trainingBreakStart, trainingBreakEnd,
      },
    }))
    .filter(({ event }) => eventVisibleTo(event, audience))
    .map(({ event, requirement }) => withRequirement(
      audience.seesAll ? event : { ...event, groupIds: [], employeeIds: shownEmployeeIds(event, audience) }, requirement, audience.seesAll,
      audience.seesAll && requirement.planTraining ? removedTrainingDays(db, event.id) : [],
    ))
}

/** Every appointment of the facility touching the year, with the chosen groups and employees (for the managers). */
export function listCalendarEvents(db: Db, facilityId: number, year: number): CalendarEventDto[] {
  const { from, to } = yearBounds(year)
  return loadCalendarEvents(db, facilityId, from, to, { seesAll: true, employeeId: null, groupId: null })
}

/** Per day of from–to: the appointments on it (only days that have some). */
export function eventsByDay(events: CalendarEventDto[], from: IsoDate, to: IsoDate): Map<IsoDate, CalendarEventDto[]> {
  const byDay = new Map<IsoDate, CalendarEventDto[]>()
  for (const event of events) {
    const first = event.date > from ? event.date : from
    const last = eventLastDay(event) < to ? eventLastDay(event) : to
    for (const date of dateRange(first, last)) byDay.set(date, [...(byDay.get(date) ?? []), event])
  }
  return byDay
}

/**
 * What the appointment dialog offers: the facility's groups and its staff who have not left before today. With
 * `eventId` (an appointment of the facility being changed) also the people on its list who cannot be chosen any more
 * (`former`: left, shown as „ausgeschieden“ and taken off the list on saving).
 */
export function calendarEventAudience(
  db: Db, facilityId: number, today: IsoDate = todayIso(), eventId: number | null = null,
): CalendarEventAudienceDto {
  const choosable = loadEmployees(db, facilityId).filter(employee => employee.leftOn === null || employee.leftOn >= today)
  const ids = new Set(choosable.map(employee => employee.id))
  const linked = eventId === null
    ? []
    : db.select({ id: employees.id, name: employees.name }).from(calendarEventEmployees)
      .innerJoin(calendarEvents, eq(calendarEvents.id, calendarEventEmployees.eventId))
      .innerJoin(employees, eq(employees.id, calendarEventEmployees.employeeId))
      .where(and(eq(calendarEventEmployees.eventId, eventId), eq(calendarEvents.facilityId, facilityId)))
      .orderBy(asc(employees.name)).all()
  return {
    groups: listGroups(db, facilityId).map(group => ({ id: group.id, name: group.name })),
    employees: choosable.map(employee => ({ id: employee.id, name: employee.name, groupId: employee.groupId })),
    former: linked.filter(person => !ids.has(person.id)),
  }
}

/**
 * On a move to another facility (moveEmployeeToFacility, in its transaction): the person leaves the lists of the old
 * facility's appointments (an emptied list narrows to „Nur Leitung und Träger“, see the triggers), so a later move back
 * brings none of them back.
 */
export function dropEventLinksOnMove(tx: Db, employeeId: number, oldFacilityId: number): void {
  const oldEvents = () => tx.select({ id: calendarEvents.id }).from(calendarEvents).where(eq(calendarEvents.facilityId, oldFacilityId))
  tx.delete(calendarEventEmployees).where(and(
    eq(calendarEventEmployees.employeeId, employeeId), inArray(calendarEventEmployees.eventId, oldEvents()),
  )).run()
  // Entries from a confirmed Pflichttermin there go along as entered by hand: a new confirmation there leaves them be.
  tx.update(employeeRequirements).set({ calendarEventId: null }).where(and(
    eq(employeeRequirements.employeeId, employeeId), inArray(employeeRequirements.calendarEventId, oldEvents()),
  )).run()
  // So do the plan's Fortbildung entries made from them (eventTraining.ts): saving such an appointment there leaves them be
  // (and does not count them as removed by hand).
  tx.update(entries).set({ calendarEventId: null }).where(and(
    eq(entries.employeeId, employeeId), inArray(entries.calendarEventId, oldEvents()),
  )).run()
  tx.delete(eventTrainingDays).where(and(
    eq(eventTrainingDays.employeeId, employeeId), inArray(eventTrainingDays.eventId, oldEvents()),
  )).run()
}

export interface CalendarEventInput {
  date: IsoDate
  endDate: IsoDate | null
  start: Minutes | null
  end: Minutes | null
  title: string
  visibility: EventVisibility
  groupIds: number[]
  employeeIds: number[]
  /** „Für alle sichtbar“ (kept only with „Bestimmte Personen“; left out = unchanged on a change, off when new). */
  visibleToAll?: boolean
  /** „Auch am Tablet“ (left out = unchanged on a change, on when new; counts where the tablet would see it). */
  onTablet?: boolean
  /** „Pflichttermin“ of that kind of the facility (null = none; left out = unchanged on a change, none when new). */
  requirementTypeId?: number | null
  /**
   * „Ist eine Fortbildung – im Dienstplan eintragen“ (only on a Pflichttermin with times) and „Ganze Dauer als Arbeitszeit
   * anrechnen“; left out = unchanged on a change, off when new (eventTraining.ts).
   */
  planTraining?: boolean
  trainingFullCredit?: boolean
  /**
   * The break of the Fortbildung entries (von–bis, both or neither; at least the legal one, trainingBreakError); left out
   * = unchanged on a change, none when new. Only with „im Dienstplan eintragen“ (dropped otherwise).
   */
  trainingBreakStart?: Minutes | null
  trainingBreakEnd?: Minutes | null
  /** Days from today on whose Fortbildung was removed by hand, to give back („wieder eintragen“; a change only). */
  restoreTraining?: { employeeId: number; date: IsoDate }[]
  /**
   * Creating it (or switching „im Dienstplan eintragen“ on for the first time) writes Fortbildung entries into an already
   * released month: confirmed (otherwise 409 event_training_released, see assertReleasedConfirmed).
   */
  confirmReleased?: boolean
}

/**
 * Who changes the appointment: `mayRecord` – may enter Pflichttermine (employees.edit); only then may an appointment be
 * made a Pflichttermin, or a Pflichttermin be changed or deleted (403 forbidden otherwise). `mayPlan` – may edit the
 * plan (plan.edit); only then may an appointment put its Fortbildung into the plan, or such an appointment be changed or
 * deleted (403). `actor`: who saves – the plan changes are recorded as theirs (needed once the plan is touched).
 * `today`: the Berlin date.
 */
export interface CalendarEventOptions {
  mayRecord?: boolean
  mayPlan?: boolean
  actor?: SessionUser
  today?: IsoDate
  now?: Date
  /**
   * The Schließzeit the save comes from (closureRequirement.ts): a new appointment is linked to it, and only so may an
   * appointment linked to a closure be changed or deleted (409 event_closure_linked otherwise, assertNotLinked).
   */
  closureId?: number
}

/**
 * The Pflichttermin of a Schließzeit is changed and deleted only at the closure: 409 event_closure_linked for any other
 * save („Teilnahme bestätigen“ is no save of the appointment and works as usual).
 */
function assertNotLinked(db: Db, id: number, options: CalendarEventOptions): void {
  const row = db.select({ closureId: calendarEvents.closureId, requirementTypeId: calendarEvents.requirementTypeId, visibility: calendarEvents.visibility })
    .from(calendarEvents).where(eq(calendarEvents.id, id)).get()
  const linked = row ? closureLinkOf(row) : null
  if (linked !== null && linked !== options.closureId) throw new ServiceError(409, 'event_closure_linked')
}

/** The acting person of a save that writes plan entries. */
function actorOf(options: CalendarEventOptions): SessionUser {
  if (!options.actor) throw new Error('calendar: plan entries need the acting user')
  return options.actor
}

/**
 * Title required. A last day must not lie before the first (the same day = one day), the appointment at most
 * MAX_EVENT_DAYS days long. A time is optional; on a one-day appointment an end needs a start and must lie after it (on
 * a longer one the start is on the first day and the end on the last, so each stands alone). „Bestimmte Gruppen“ needs
 * at least one group of the facility, „Bestimmte Personen“ at least one employee of it (400 otherwise); the other
 * choices keep no list. „Für alle sichtbar“ is kept only with „Bestimmte Personen“ (dropped – not refused – otherwise,
 * like the list of another choice: the dialog may still carry it from an earlier choice).
 */
function normalizeEvent(db: Db, facilityId: number, input: CalendarEventInput): NormalizedEvent {
  const title = input.title.trim()
  if (!title) throw new ServiceError(400, 'title_required')
  const endDate = input.endDate === null || input.endDate === input.date ? null : input.endDate
  if (endDate !== null && endDate < input.date) throw new ServiceError(400, 'event_end_before_start')
  const event = { ...input, title, endDate }
  if (eventDayCount(event) > MAX_EVENT_DAYS) throw new ServiceError(400, 'event_too_long')
  if (endDate === null && input.end !== null && (input.start === null || input.end <= input.start)) {
    throw new ServiceError(400, 'span_end_before_start')
  }
  const groupIds = input.visibility === 'groups' ? [...new Set(input.groupIds)] : []
  const employeeIds = input.visibility === 'employees' ? [...new Set(input.employeeIds)] : []
  if (input.visibility === 'groups') {
    const own = groupIds.length === 0
      ? []
      : db.select({ id: groups.id }).from(groups).where(and(eq(groups.facilityId, facilityId), inArray(groups.id, groupIds))).all()
    if (groupIds.length === 0 || own.length !== groupIds.length) throw new ServiceError(400, 'event_groups_required')
  }
  if (input.visibility === 'employees') {
    const own = employeeIds.length === 0
      ? []
      : db.select({ id: employees.id }).from(employees)
        .where(and(eq(employees.facilityId, facilityId), inArray(employees.id, employeeIds))).all()
    if (employeeIds.length === 0 || own.length !== employeeIds.length) throw new ServiceError(400, 'event_employees_required')
  }
  // A Pflichttermin is for the people it names, who see it: never „Nur Leitung und Träger“; a kind of the facility,
  // not the Führungszeugnis nor a JArbSchG examination (400 event_requirement_kind; isEventRequirementKind).
  const requirementTypeId = input.requirementTypeId ?? null
  if (requirementTypeId !== null) {
    const own = db.select({ id: requirementTypes.id, builtinKey: requirementTypes.builtinKey }).from(requirementTypes)
      .where(and(eq(requirementTypes.id, requirementTypeId), eq(requirementTypes.facilityId, facilityId))).get()
    if (!own) throw new ServiceError(404, 'requirement_type_not_found')
    if (!isEventRequirementKind(own.builtinKey)) throw new ServiceError(400, 'event_requirement_kind')
    if (input.visibility === 'leaders') throw new ServiceError(400, 'event_requirement_audience')
  }
  // „Im Dienstplan eintragen“ only on a Pflichttermin (400 event_training_requirement when asked without; taking
  // „Pflichttermin“ off takes it off too) and only with a time from–to, which goes on each day (400 event_training_times).
  if (input.planTraining === true && requirementTypeId === null) throw new ServiceError(400, 'event_training_requirement')
  const planTraining = requirementTypeId !== null && input.planTraining === true
  if (planTraining && (input.start === null || input.end === null || input.end <= input.start)) {
    throw new ServiceError(400, 'event_training_times')
  }
  const trainingFullCredit = planTraining && input.trainingFullCredit === true
  // Its break: inside the time and at least the legal one (400 event_training_break / event_training_break_short).
  const trainingBreak = planTraining
    ? { start: input.trainingBreakStart ?? null, end: input.trainingBreakEnd ?? null }
    : { start: null, end: null }
  const breakError = planTraining ? trainingBreakError({ start: input.start!, end: input.end! }, trainingBreak) : null
  if (breakError) throw new ServiceError(400, breakError)
  return {
    ...event, groupIds, employeeIds, visibleToAll: input.visibility === 'employees' && input.visibleToAll === true,
    onTablet: input.onTablet !== false,
    requirementTypeId, planTraining, trainingFullCredit,
    trainingBreakStart: trainingBreak.start, trainingBreakEnd: trainingBreak.end,
  }
}

type NormalizedEvent = CalendarEventInput & {
  visibleToAll: boolean; onTablet: boolean; requirementTypeId: number | null; planTraining: boolean; trainingFullCredit: boolean
  trainingBreakStart: Minutes | null; trainingBreakEnd: Minutes | null
}

/**
 * A page still open from before „Wer sieht den Termin?“ sends the old yes/no (`visibleToStaff`) and no choice: 400
 * event_page_outdated („bitte die Seite neu laden“) instead of a bare validation error. Anything else passes on unchanged.
 */
export function assertCurrentEventClient(body: unknown): unknown {
  if (body !== null && typeof body === 'object' && 'visibleToStaff' in body && !('visibility' in body)) {
    throw new ServiceError(400, 'event_page_outdated')
  }
  return body
}

/** Matches the facility's appointment with this id. */
const ownEvent = (facilityId: number, id: number) => and(eq(calendarEvents.id, id), eq(calendarEvents.facilityId, facilityId))

/** Writes the appointment's lists (after the old rows went: see the triggers of the migration calendar_event_audience). */
function writeAudience(tx: Db, id: number, event: CalendarEventInput): void {
  if (event.groupIds.length) tx.insert(calendarEventGroups).values(event.groupIds.map(groupId => ({ eventId: id, groupId }))).run()
  if (event.employeeIds.length) {
    tx.insert(calendarEventEmployees).values(event.employeeIds.map(employeeId => ({ eventId: id, employeeId }))).run()
  }
}

/** The columns of the appointment's own row. */
function eventRow(event: NormalizedEvent) {
  const {
    date, endDate, start, end, title, visibility, visibleToAll, onTablet, requirementTypeId, planTraining, trainingFullCredit, trainingBreakStart,
    trainingBreakEnd,
  } = event
  return {
    date, endDate, start, end, title, visibility, visibleToAll, onTablet, requirementTypeId, planTraining, trainingFullCredit, trainingBreakStart,
    trainingBreakEnd,
  }
}

/** The name of the facility's kind (null for none). */
function requirementName(db: Db, typeId: number | null): string | null {
  if (typeId === null) return null
  return db.select({ name: requirementTypes.name }).from(requirementTypes).where(eq(requirementTypes.id, typeId)).get()?.name ?? null
}

/**
 * A new appointment; with „im Dienstplan eintragen“ its Fortbildung goes into the plan in the same transaction, on all
 * its days – also those before today, which later changes leave as they are (syncEventTraining; `planEntries` says what
 * was entered and which days were left out). Entries in an already released month only with `confirmReleased` (409
 * event_training_released otherwise, assertReleasedConfirmed).
 */
export function createCalendarEvent(
  db: Db, facilityId: number, input: CalendarEventInput, options: CalendarEventOptions = {},
): CalendarEventDto & { planEntries?: EventTrainingResultDto } {
  if (!mayChangeEvent((input.requirementTypeId ?? null) !== null, !!options.mayRecord)) throw new ServiceError(403, 'forbidden')
  if (!mayChangeTrainingEvent(input.planTraining === true, !!options.mayPlan)) throw new ServiceError(403, 'forbidden')
  const event = normalizeEvent(db, facilityId, input)
  return db.transaction((tx) => {
    const row = tx.insert(calendarEvents).values({ ...eventRow(event), facilityId, closureId: options.closureId ?? null }).returning(eventColumns).get()
    writeAudience(tx, row.id, event)
    const dto = withRequirement(
      { ...row, groupIds: event.groupIds, employeeIds: event.employeeIds },
      {
        requirementTypeId: event.requirementTypeId, requirementName: requirementName(tx, event.requirementTypeId), attendanceConfirmedAt: null,
        planTraining: event.planTraining, trainingFullCredit: event.trainingFullCredit,
        trainingBreakStart: event.trainingBreakStart, trainingBreakEnd: event.trainingBreakEnd,
      },
      true,
    )
    const written: IsoDate[] = []
    const planEntries = event.planTraining
      ? syncEventTraining(tx, actorOf(options), facilityId, row.id, {
          now: options.now, today: options.today, pastToo: true, onWrite: cell => written.push(cell.date),
        })
      : null
    assertReleasedConfirmed(tx, facilityId, written, input.confirmReleased === true)
    return planEntries ? { ...dto, planEntries } : dto
  })
}

/**
 * Creating a Pflichttermin with „im Dienstplan eintragen“ (or switching it on for the first time) that writes entries
 * into an already released month asks first: 409 event_training_released with the months (`details.months`, YYYY-MM)
 * and the number of entries there (`details.entries`) – the transaction is rolled back – until `confirmed`. The month
 * then shows these cells as changes and has to be released again.
 */
function assertReleasedConfirmed(tx: Db, facilityId: number, written: readonly IsoDate[], confirmed: boolean): void {
  if (confirmed || written.length === 0) return
  const released = new Map<string, boolean>()
  const inReleased = (date: IsoDate) => {
    const month = date.slice(0, 7)
    if (!released.has(month)) released.set(month, isMonthReleased(tx, facilityId, date))
    return released.get(month)!
  }
  const hits = written.filter(inReleased)
  if (hits.length === 0) return
  throw new ServiceError(409, 'event_training_released', { months: [...new Set(hits.map(date => date.slice(0, 7)))].sort(), entries: hits.length })
}

/**
 * Another facility's appointment gives event_not_found. A Pflichttermin whose attendance was confirmed takes the entries
 * along (followConfirmedEvent): to its new last day and kind, or – „Pflichttermin“ taken off – they stay as entered.
 * Its Fortbildung entries in the plan from today on follow it as well (syncEventTraining: added, changed, moved, removed
 * – also all of them when „im Dienstplan eintragen“ goes off; days before today stay as they are, days removed by hand
 * stay out unless `restoreTraining` gives them back); such an appointment, before or after, only with `mayPlan` (403).
 * Switching „im Dienstplan eintragen“ on for one that never planned any (neverPlannedTraining) is like creating it: its
 * days before today get their entries too, and entries in a released month need `confirmReleased` (409 otherwise).
 * Returns what changed in the plan (null when it plans nothing and had nothing there).
 */
export function updateCalendarEvent(
  db: Db, facilityId: number, id: number, input: CalendarEventInput, options: CalendarEventOptions = {},
): EventTrainingResultDto | null {
  const before = db.select({
    requirementTypeId: calendarEvents.requirementTypeId, attendanceConfirmedAt: calendarEvents.attendanceConfirmedAt,
    planTraining: calendarEvents.planTraining, trainingFullCredit: calendarEvents.trainingFullCredit,
    trainingBreakStart: calendarEvents.trainingBreakStart, trainingBreakEnd: calendarEvents.trainingBreakEnd,
    visibleToAll: calendarEvents.visibleToAll, onTablet: calendarEvents.onTablet,
  }).from(calendarEvents).where(ownEvent(facilityId, id)).get()
  if (!before) throw new ServiceError(404, 'event_not_found')
  assertNotLinked(db, id, options)
  const today = options.today ?? todayIso(options.now)
  const requirementTypeId = input.requirementTypeId === undefined ? before.requirementTypeId : input.requirementTypeId
  if (!mayChangeEvent(before.requirementTypeId !== null || requirementTypeId !== null, !!options.mayRecord)) throw new ServiceError(403, 'forbidden')
  const planTraining = input.planTraining ?? before.planTraining
  const trainingFullCredit = input.trainingFullCredit ?? before.trainingFullCredit
  const touchesPlan = before.planTraining || (planTraining && requirementTypeId !== null) || hasTrainingEntries(db, id, today)
  if (!mayChangeTrainingEvent(touchesPlan, !!options.mayPlan)) throw new ServiceError(403, 'forbidden')
  // Taking „Pflichttermin“ off takes „im Dienstplan eintragen“ off with it (left out = as before; asked for explicitly
  // without a Pflichttermin: 400, see normalizeEvent).
  const event = normalizeEvent(db, facilityId, {
    ...input, visibleToAll: input.visibleToAll ?? before.visibleToAll, onTablet: input.onTablet ?? before.onTablet,
    requirementTypeId, planTraining: input.planTraining === true || (requirementTypeId !== null && planTraining), trainingFullCredit,
    trainingBreakStart: input.trainingBreakStart === undefined ? before.trainingBreakStart : input.trainingBreakStart,
    trainingBreakEnd: input.trainingBreakEnd === undefined ? before.trainingBreakEnd : input.trainingBreakEnd,
  })
  // Switched on for the first time (it never put a Fortbildung into the plan): like creating it, its days before today too.
  const firstOn = !before.planTraining && event.planTraining && neverPlannedTraining(db, id)
  return db.transaction((tx) => {
    const confirmation = followConfirmedEvent(tx, id, before, event, today)
    // The lists first: emptying one turns the appointment into „Nur Leitung und Träger“, the update then sets the choice.
    tx.delete(calendarEventGroups).where(eq(calendarEventGroups.eventId, id)).run()
    tx.delete(calendarEventEmployees).where(eq(calendarEventEmployees.eventId, id)).run()
    // Saved in the calendar (only possible once the link no longer counts, assertNotLinked): no Schließzeit's any more.
    tx.update(calendarEvents).set({ ...eventRow(event), ...confirmation, ...(options.closureId === undefined ? { closureId: null } : {}) })
      .where(eq(calendarEvents.id, id)).run()
    writeAudience(tx, id, event)
    if (!touchesPlan) return null
    const written: IsoDate[] = []
    const result = syncEventTraining(tx, actorOf(options), facilityId, id, {
      now: options.now, today, restore: input.restoreTraining, pastToo: firstOn, onWrite: cell => written.push(cell.date),
    })
    if (firstOn) assertReleasedConfirmed(tx, facilityId, written, input.confirmReleased === true)
    return result
  })
}

/**
 * Deletes the facility's appointment (its lists go along); other ids are ignored. The entries a confirmation of a
 * Pflichttermin created stay with the people (their link becomes null). A Pflichttermin only with `mayRecord` (403).
 * Its Fortbildung entries in the plan from today on go first (only those made from it, logged as plan changes); those
 * before today stay, as entered by hand. Such an appointment only with `mayPlan` (403). Returns what was removed from
 * the plan (null when nothing was there).
 */
export function deleteCalendarEvent(db: Db, facilityId: number, id: number, options: CalendarEventOptions = {}): EventTrainingResultDto | null {
  const row = db.select({ requirementTypeId: calendarEvents.requirementTypeId, planTraining: calendarEvents.planTraining })
    .from(calendarEvents).where(ownEvent(facilityId, id)).get()
  if (!row) return null
  assertNotLinked(db, id, options)
  if (!mayChangeEvent(row.requirementTypeId !== null, !!options.mayRecord)) throw new ServiceError(403, 'forbidden')
  const today = options.today ?? todayIso(options.now)
  const touchesPlan = row.planTraining || hasTrainingEntries(db, id, today)
  if (!mayChangeTrainingEvent(touchesPlan, !!options.mayPlan)) throw new ServiceError(403, 'forbidden')
  return db.transaction((tx) => {
    const removed = touchesPlan ? syncEventTraining(tx, actorOf(options), facilityId, id, { removeAll: true, now: options.now, today }) : null
    tx.delete(calendarEvents).where(ownEvent(facilityId, id)).run()
    return removed
  })
}
