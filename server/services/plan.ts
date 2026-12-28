import { and, asc, eq, gte, inArray, isNotNull, isNull, lte } from 'drizzle-orm'
import { groupAttendance } from '../../shared/domain/attendance'
import { computeDay, computeRange, countedEntries, stampsCountOnTop, summarize, wholeTimedDayDecides } from '../../shared/domain/balance'
import { cellKey, parseCellKey } from '../../shared/domain/cells'
import { closureAppliesTo, closureFor } from '../../shared/domain/closureOnlyLeave'
import { addDays, daysInMonth, isoWeekNumber, isWeekend, monthDates, toIsoDate, weekday, weekStart } from '../../shared/domain/dates'
import { holidayIn, type HolidayRules } from '../../shared/domain/holidays'
import {
  changeHistory, diffCells, ownEntries, snapshotCells, type CellState, type ReleasedChange, type ReleasedState,
} from '../../shared/domain/releaseDiff'
import { can } from '../../shared/domain/permissions'
import { creditedDayMinutes, stampsOffPlanOn, workedDayEntries } from '../../shared/domain/stamping'
import { countsForBalance, isEmployedInRange, isEmployedOn } from '../../shared/domain/targets'
import type { CodeKey, IsoDate } from '../../shared/domain/types'
import type { EventAudience } from '../../shared/domain/calendarEvents'
import { dayWarnings, timeWarnings, type DayHoursContext, type EmployeeDay, type Warning } from '../../shared/domain/warnings'
import { plannedLawWarnings, recordedLawWarnings, usesStampedHints } from '../../shared/domain/workingTimeLaw'
import { isMinorOn } from '../../shared/domain/youthProtection'
import type {
  ActualCellDto, ChangeDto, ClosureDto, DayRowDto, EntryDto, HelperDto, MonthPlanAdminDto, MonthPlanDto, MyPlanDayDto, MyPlanDto,
  MyPlanEntryDto, PendingChangeDto, SessionUser, SnapshotData, TimeRecordDto, WeekSummaryDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, entries, facilities, helpOuts } from '../db/schema'
import { ServiceError } from '../lib/errors'
import { maskSnapshot, seesProtectedCodes, withoutPrivateCodes } from '../lib/protectedCodes'
import { activeTrackingFrom } from './appSettings'
import { autoEventsFor } from './autoEvents'
import { computeBalances } from './balances'
import { eventAudienceOf, eventsByDay, loadCalendarEvents } from './calendar'
import { loadSickLeaves, sickLeavesByCell } from './earlySickLeaves'
import { childSickWarnings } from './employeeChildren'
import { trainingConflictWarnings } from './eventTraining'
import { groupNames, snapshotGroupNames } from './groups'
import { listHelpers } from './helpOuts'
import { facilityHolidayRules } from './holidayRules'
import { ownLeaveHints } from './leaveRequests'
import { absenceSpansOf, longAbsenceDays, longAbsencePlan, ownLongAbsenceDates, storedAbsenceCells, type PersonSpan } from './longAbsence'
import { maternityPlanWarnings } from './maternity'
import { loadHoursContext, withOpeningHours } from './openingHours'
import { fullParentalLeaveDates, parentalLeavePlanCells } from './parentalLeave'
import {
  closureOn, groupByEmployee, loadClosures, loadCodes, loadCoverageRules, loadEmployee, loadEmployees, loadEntries,
  loadTemplates, ownCellFilter, type EmployeeRecord,
} from './queries'
import { buildSnapshot, loadReleases, type StoredRelease } from './release'
import { staffingWarnings } from './staffingReport'
import { actualTimeFor, loadTimeRecords } from './timeTracking'
import { markReturnedLeave } from './vacationStamps'
import { loadWarningAcks } from './warningAcks'
import { listWarningRules } from './warningRules'
import { weekTemplateNames, weekTemplateUsesOf } from './weekTemplates'
import { birthYearsOf, youthPlanWarnings } from './youthProtection'

/** Leave entries: beside them „Mein Dienstplan“ still shows the person's own long absence. */
const LEAVE_KEYS: readonly CodeKey[] = ['vacation', 'special_leave', 'overtime_off']

function monthBounds(year: number, month: number): { monthStart: IsoDate; monthEnd: IsoDate } {
  return { monthStart: toIsoDate(year, month, 1), monthEnd: toIsoDate(year, month, daysInMonth(year, month)) }
}

/**
 * Warnings, week totals, balances and actuals. The staff's figures use all their entries (help-outs elsewhere count on
 * their one account), but a day spent in another plan only counts as filled, not for this facility's coverage. Helpers
 * count for coverage only: B gets no other data about them. The "Im Dienst erkrankt" markers are those of the own staff
 * only; a marked day has no time warnings and its recorded time never counts as deviating (the plan is credited).
 */
function buildAdminData(
  db: Db, facilityId: number, staff: EmployeeRecord[], helpers: HelperDto[], closures: ClosureDto[],
  year: number, month: number, today: IsoDate, hours: DayHoursContext, showsChildSickEntitlement = true, showsMaternity = true,
  showsBirthYearHint = true, spans?: Map<number, PersonSpan[]>,
): Omit<MonthPlanAdminDto, 'pendingChanges' | 'releasedEmployees'> {
  const { monthStart, monthEnd } = monthBounds(year, month)
  const rangeStart = weekStart(monthStart)
  const rangeEnd = addDays(weekStart(monthEnd), 6)
  // The day before the month for the rest period (§ 5 ArbZG) of its first day; the weeks usually start earlier anyway.
  const dayBefore = addDays(monthStart, -1)
  const byEmployee = groupByEmployee(loadEntries(db, {
    from: rangeStart < monthStart ? rangeStart : dayBefore, to: rangeEnd, homeFacilityId: facilityId,
  }))
  const helperIds = helpers.map(helper => helper.employeeId)
  const helperEntries = helperIds.length === 0
    ? []
    : loadEntries(db, { from: monthStart, to: monthEnd, employeeIds: helperIds })
  const helpersHere = groupByEmployee(helperEntries.filter(entry => entry.helpFacilityId === facilityId))
  // A day of the home facility holding only its closure bookings is free for a help-out here (they give way to it).
  const closureBookings = new Set(helperIds.length === 0
    ? []
    : db.select({ id: entries.id }).from(entries).where(and(
        inArray(entries.employeeId, helperIds), gte(entries.date, monthStart), lte(entries.date, monthEnd),
        isNotNull(entries.closureId), isNull(entries.helpFacilityId),
      )).all().map(row => row.id))
  const helperBusy: Record<number, IsoDate[]> = {}
  for (const id of helperIds) {
    helperBusy[id] = [...new Set(helperEntries
      .filter(entry => entry.employeeId === id && entry.helpFacilityId !== facilityId && !closureBookings.has(entry.id))
      .map(entry => entry.date))]
  }
  // Group rules name their group in the warning.
  const names = groupNames(db, facilityId)
  const rules = loadCoverageRules(db, facilityId)
    .map(rule => rule.groupId === null ? rule : { ...rule, groupName: names[rule.groupId] ?? '' })
  // The plan's days are checked against this facility's holidays; each person's own working days follow their info.
  const holidays = facilityHolidayRules(db, facilityId)
  const actualOf = actualTimeFor(db, facilityId, today)
  const trackingFrom = activeTrackingFrom(db, facilityId, today)
  const recordsByCell = new Map<string, TimeRecordDto[]>()
  if (trackingFrom !== null) {
    for (const record of loadTimeRecords(db, { from: dayBefore, to: monthEnd })) {
      const key = cellKey(record.employeeId, record.date)
      recordsByCell.set(key, [...(recordsByCell.get(key) ?? []), record])
    }
  }
  const staffIds = staff.map(employee => employee.id)
  const sickLeaves = sickLeavesByCell(loadSickLeaves(db, staffIds, monthStart, monthEnd))
  // „Im Dienst erkrankt“ of the day before the month: its stamped end gives no rest period for the first day.
  const markedBefore = new Set(Object.keys(sickLeavesByCell(loadSickLeaves(db, staffIds, dayBefore, dayBefore))))
  const isMarked = (key: string) => key in sickLeaves || markedBefore.has(key)
  const dayEntriesOf = (employeeId: number, date: IsoDate) => (byEmployee.get(employeeId) ?? []).filter(entry => entry.date === date)
  /**
   * A day's entries as its stamps are checked (workedDayEntries, as on the time page): without an Urlaub given back and,
   * for a flexible person, as the hours account counts the day.
   */
  const workedEntriesOf = (employee: EmployeeRecord, date: IsoDate) => workedDayEntries(
    countedEntries(dayEntriesOf(employee.id, date), date, actualOf(employee.id)), recordsByCell.get(cellKey(employee.id, date)) ?? [],
    employee.flexibleHours,
  )
  /** A past day of the tracking range, not marked, whose stamps count: it gets the stamped law hints, not the planned. */
  const stampedLawDay = (employee: EmployeeRecord, date: IsoDate) => {
    const key = cellKey(employee.id, date)
    return trackingFrom !== null && trackingFrom <= date && date < today && isEmployedOn(employee.info, date) && !isMarked(key)
      && usesStampedHints({ entries: workedEntriesOf(employee, date), records: recordsByCell.get(key) ?? [] })
  }

  // Birth years (personal data) only to tell the days a person is under 18; never sent.
  const birthYears = birthYearsOf(db, staffIds)
  // „Längere Abwesenheit“: such a day needs no entry; duties still planned in an entered one do not count for coverage.
  const absenceDays = longAbsenceDays(db, staff, rangeStart < dayBefore ? rangeStart : dayBefore, rangeEnd, spans)
  const warnings: Warning[] = monthDates(year, month).flatMap((date) => {
    const closure = closureOn(closures, date)
    const staffDays: EmployeeDay[] = staff.map((employee) => {
      const dayEntries = (byEmployee.get(employee.id) ?? []).filter(entry => entry.date === date)
      // Staff entries planned elsewhere are help-elsewhere markers (one day, one plan).
      const busyElsewhere = dayEntries.some(entry => entry.helpFacilityId !== null)
      return {
        employeeId: employee.id, groupId: employee.groupId, info: employee.info, entries: busyElsewhere ? [] : dayEntries, busyElsewhere,
        longAbsence: absenceDays.get(cellKey(employee.id, date)),
        // „Urlaub nur an Schließtagen“: a „Schließtag“ is an ordinary working day for them, checked as such.
        ...(closure && !closureAppliesTo(employee, closure.mode, date) ? { worksOnClosure: true } : {}),
      }
    })
    // Helpers have no home group here: their duties count for a group only with an entry group. They count for
    // coverage only, so their info (a placeholder) is never read.
    const helperDays: EmployeeDay[] = helpers.map(helper => ({
      employeeId: helper.employeeId,
      groupId: null,
      info: { hours: [], leftOn: null, holidays },
      entries: (helpersHere.get(helper.employeeId) ?? []).filter(entry => entry.date === date),
      coverageOnly: true,
    }))
    // Working time law (§ 3, § 4 Satz 3, § 5 ArbZG) of the own staff on every day they are employed, weekends included,
    // with all their entries (a help-out elsewhere is work too). Helpers are checked in their home facility's plan. A
    // past day with stamps gets the stamped hints instead (below). On a day under 18 the JArbSchG's break rules replace
    // § 4 Satz 3 (youthPlanWarnings).
    const lawWarnings = staff.filter(employee => isEmployedOn(employee.info, date) && !stampedLawDay(employee, date))
      .flatMap(employee => plannedLawWarnings(
        date, employee.id, dayEntriesOf(employee.id, date), dayEntriesOf(employee.id, addDays(date, -1)),
        isMinorOn(employee.birthday, birthYears.get(employee.id) ?? null, date),
      ))
    return [...dayWarnings(date, [...staffDays, ...helperDays], rules, closure !== null, holidays, hours), ...lawWarnings]
  })
  // The state's presence rules (Personalschlüssel) per group and time of day.
  warnings.push(...staffingWarnings(db, facilityId, year, month))
  // More „Kind krank“ days than the entitlement of the year (§ 45 SGB V): a hint on the person's last such day; the
  // numbers (they tell the children and „alleinerziehend“) only for viewers of the personal data.
  // Not at all for a viewer without the health data (it would tell „Kind krank“ behind „abwesend“).
  if (showsMaternity) warnings.push(...childSickWarnings(db, staff, year, month, showsChildSickEntitlement))
  // Mutterschutz (§§ 4–6 MuSchG): the hints of a case with their reason only for viewers of the case (employees.sickness),
  // everybody else „Arbeitszeitgrenze überschritten“ (pregnancy is health data).
  warnings.push(...maternityPlanWarnings(db, staff, year, month, showsMaternity))
  // Jugendarbeitsschutz (JArbSchG) on the days a person is under 18, from the planned entries of whole weeks; „Geburtsjahr
  // fehlt“ only for whoever can enter it (employees.personal).
  warnings.push(...youthPlanWarnings(db, staff, year, month, dayEntriesOf, showsBirthYearHint))
  // „Fortbildung nicht eingetragen“: a Pflichttermin's Fortbildung kept out of a day by an entry in its time (eventTraining.ts).
  warnings.push(...trainingConflictWarnings(db, facilityId, monthStart, monthEnd, today))

  const actuals: Record<string, ActualCellDto> = {}
  if (trackingFrom !== null) {
    for (const date of monthDates(year, month)) {
      if (date < trackingFrom || date >= today) continue
      for (const employee of staff) {
        if (!isEmployedOn(employee.info, date)) continue
        const key = cellKey(employee.id, date)
        const dayEntries = (byEmployee.get(employee.id) ?? []).filter(entry => entry.date === date)
        const records = recordsByCell.get(key) ?? []
        const marked = key in sickLeaves
        // Stamps deleted after their period: the day shows what it counted, without hints about the stamps.
        const actual = actualOf(employee.id)
        // A day whose Urlaub was given back counts without it; „Flexible Arbeitszeit“ and such a day take stamps away from
        // the plan without the hints „gestempelt ohne Dienst“ / „gestempelt trotz Abwesenheit“.
        const counting = countedEntries(dayEntries, date, actual)
        const offPlan = stampsOffPlanOn(employee.info, date, employee.flexibleHours, counting.length !== dayEntries.length)
        if (actual?.creditedDates?.has(date) === true) {
          actuals[key] = { minutes: actual.minutesByDate.get(date) ?? 0, open: false, deviates: false }
          continue
        }
        if (!marked) {
          // A duty left in an entered long absence has its own hint („Dienst während längerer Abwesenheit“), no „Stempel fehlt“.
          const away = absenceDays.get(key) === 'stored'
          warnings.push(...timeWarnings(date, employee.id, workedDayEntries(counting, records, employee.flexibleHours), records, employee.breakMode, offPlan)
            .filter(warning => !away || warning.type !== 'missing_record'))
          const before = addDays(date, -1)
          const beforeKey = cellKey(employee.id, before)
          // The day before counts only when it lies in the tracking range too and is not marked „Im Dienst erkrankt“.
          const previous = before >= trackingFrom && isEmployedOn(employee.info, before) && !isMarked(beforeKey)
            ? { entries: workedEntriesOf(employee, before), records: recordsByCell.get(beforeKey) ?? [] }
            : null
          warnings.push(...recordedLawWarnings(date, employee.id, { entries: workedEntriesOf(employee, date), records }, employee.breakMode, previous))
        }
        if (records.length === 0) continue
        // Home-office minutes count as stamped, so a stamped day with home office does not show as deviating.
        const minutes = creditedDayMinutes(records, dayEntries, employee.breakMode, employee.flexibleHours)
        const planned = computeDay(employee.info, date, counting).credit
        // A whole Büro/home-office day counts its target whatever was stamped: its stamps never deviate (wholeTimedDayDecides).
        // Nor do stamps away from the plan: counted on top of a flexible person's free day, or on a day given back.
        const onTop = (employee.flexibleHours && stampsCountOnTop(counting)) || counting.length !== dayEntries.length
        const deviates = !marked && !onTop && !wholeTimedDayDecides(counting) && Math.abs(minutes - planned) > 15
        actuals[key] = { minutes, open: records.some(record => record.end === null), deviates }
      }
    }
  }

  const weeks: WeekSummaryDto[] = []
  const templateNames = weekTemplateNames(db, facilityId, rangeStart, monthEnd)
  const templateUses = weekTemplateUsesOf(db, facilityId, rangeStart, monthEnd)
  for (let start = rangeStart; start <= monthEnd; start = addDays(start, 7)) {
    const end = addDays(start, 6)
    weeks.push({
      weekStart: start,
      weekEnd: end,
      weekNumber: isoWeekNumber(start),
      templateName: templateNames.get(start)?.['0'] ?? null,
      templateNames: templateNames.get(start) ?? {},
      templateUses: templateUses.get(start)?.uses ?? [],
      templateChangedSince: templateUses.get(start)?.changedSince ?? false,
      totals: staff.map(employee => ({
        employeeId: employee.id,
        // Only the days the hours account counts (countsForBalance): weeks before „Stundenkonto ab“ show no difference.
        ...summarize(computeRange(employee.info, byEmployee.get(employee.id) ?? [], start, end, actualOf(employee.id))
          .filter(day => countsForBalance(employee.info, day.date))),
      })),
    })
  }

  // Time warnings were appended after all plan warnings; Array.prototype.sort is stable.
  warnings.sort((a, b) => a.date.localeCompare(b.date))
  return {
    warnings, weeks, balances: computeBalances(db, facilityId, staff, monthEnd, today), actuals, helpers, helperBusy, sickLeaves,
    warningAcks: loadWarningAcks(db, facilityId, monthStart, monthEnd),
    warningRules: listWarningRules(db, facilityId),
  }
}

function changeFromKey(key: string): Pick<ChangeDto, 'field' | 'employeeId' | 'date'> {
  const [prefix, date] = key.split('|') as [string, string]
  if (prefix === 'info1' || prefix === 'info2') return { field: prefix, employeeId: null, date }
  const cell = parseCellKey(key)
  return { field: 'entry', employeeId: cell.employeeId, date: cell.date }
}

function toChangeDtos(history: Map<string, ReleasedChange[]>): Record<string, ChangeDto[]> {
  const changes: Record<string, ChangeDto[]> = {}
  for (const [key, list] of history) {
    changes[key] = list.map(change => ({
      ...changeFromKey(key), before: change.before, after: change.after,
      changedAt: change.releasedAt, changedBy: change.releasedBy,
    }))
  }
  return changes
}

function facilityNameIfSeveral(db: Db, facilityId: number): string | null {
  const all = db.select({ id: facilities.id, name: facilities.name }).from(facilities).all()
  return all.length > 1 ? all.find(facility => facility.id === facilityId)?.name ?? null : null
}

/** Names of the facility and of every facility the shown entries were planned in. */
function facilityNamesFor(db: Db, facilityId: number, shownEntries: EntryDto[]): Record<number, string> {
  const ids = [...new Set([facilityId, ...shownEntries.flatMap(entry => entry.helpFacilityId ?? [])])]
  return Object.fromEntries(db.select({ id: facilities.id, name: facilities.name }).from(facilities)
    .where(inArray(facilities.id, ids)).all().map(row => [row.id, row.name]))
}

/**
 * Changes and pending changes concern a plan's own cells only: help-elsewhere markers belong to another plan. Their texts
 * name the facility's group of a duty counting for another group, as the group was called in that state (a release: at
 * release time; the draft: now).
 */
function ownCellsOf(db: Db, facilityId: number): (data: SnapshotData) => Map<string, CellState> {
  const namesOf = snapshotGroupNames(db, facilityId)
  return data => snapshotCells({ ...data, entries: ownEntries(facilityId, data.entries) }, namesOf(data))
}

/** Per group of the shown plan and day: the persons working in that group (see groupAttendance); no groups = {}. */
function attendanceOf(facilityId: number, shown: SnapshotData, year: number, month: number): MonthPlanDto['attendance'] {
  const groups = shown.groups ?? []
  if (groups.length === 0) return {}
  const homeGroups = new Map(shown.employees.map(employee => [employee.id, employee.groupId ?? null]))
  return groupAttendance(facilityId, groups.map(group => group.id), homeGroups, shown.entries, monthDates(year, month))
}

function releasedStates(db: Db, facilityId: number, releases: StoredRelease[]): ReleasedState[] {
  const ownCells = ownCellsOf(db, facilityId)
  return releases.map(release => ({ releasedAt: release.releasedAt, releasedBy: release.releasedBy, cells: ownCells(release.data) }))
}

/**
 * The month's day rows with the shown plan's closures and Info fields (none when no plan is shown); holidays are those
 * of the given rules (a facility's plan: the facility; a person's own plan: their home facility). The automatic events
 * and the appointments (those `audience` may see, on each of their days) are those of that facility as they are now,
 * also for a released month: they are not part of a release.
 */
function dayRows(
  db: Db, facilityId: number, year: number, month: number, shownDays: SnapshotData['days'], holidays: HolidayRules,
  audience: EventAudience,
): DayRowDto[] {
  const byDate = new Map(shownDays.map(day => [day.date, day]))
  const { monthStart, monthEnd } = monthBounds(year, month)
  const events = autoEventsFor(db, facilityId, monthStart, monthEnd)
  const appointments = eventsByDay(loadCalendarEvents(db, facilityId, monthStart, monthEnd, audience), monthStart, monthEnd)
  return monthDates(year, month).map(date => ({
    date,
    weekday: weekday(date),
    isWeekend: isWeekend(date),
    holidayKey: holidayIn(date, holidays),
    closureLabel: byDate.get(date)?.closureLabel ?? null,
    info1: byDate.get(date)?.info1 ?? '',
    info2: byDate.get(date)?.info2 ?? '',
    autoEvents: events.get(date) ?? [],
    events: appointments.get(date) ?? [],
  }))
}

/** The cell keys (`employeeId|date`) of the shown persons only. */
const cellsOfShown = <T>(cells: Record<string, T>, isShown: (employeeId: number) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(cells).filter(([key]) => !key.includes('|') || key.startsWith('info') || isShown(Number(key.split('|')[0]))))

/** How the plan is asked for: on screen, or as the print view (also the PDF) with „Stunden mitdrucken“ or without. */
export interface PlanView { print: boolean; hours: boolean }
const SCREEN_VIEW: PlanView = { print: false, hours: false }

/**
 * `eventAudience`: whose appointments the days carry (default the viewer's; the print view: eventAudienceForPrint).
 * `view`: the hours only on screen or with „Stunden mitdrucken“, and only for a plan editor (planHoursFor).
 */
export function getMonthPlan(
  db: Db, viewer: SessionUser, facilityId: number, year: number, month: number, today: IsoDate,
  eventAudience: EventAudience = eventAudienceOf(db, viewer), view: PlanView = SCREEN_VIEW,
): MonthPlanDto {
  const seesHours = can(viewer.permissions, 'plan.edit') && (!view.print || view.hours)
  return planHoursFor(withAwayDays(monthPlanOf(db, viewer, facilityId, year, month, today, eventAudience)), seesHours)
}

/**
 * `longAbsence.away`: the shown persons' days of the month inside a long absence (from the periods, before planHoursFor
 * takes them away from whoever may not see the line), without the reason – so the day overview leaves out a person on
 * such a day alike for every viewer, also on a day with Urlaub, a Fortbildung or a (masked) Krank entry.
 */
function withAwayDays(plan: MonthPlanDto): MonthPlanDto {
  const shown = new Set(plan.employees.map(employee => employee.id))
  const away = new Set(plan.longAbsence.people.filter(item => shown.has(item.employeeId)).flatMap(item => plan.days
    .filter(day => item.from <= day.date && (item.to === null || day.date <= item.to))
    .map(day => cellKey(item.employeeId, day.date))))
  return { ...plan, longAbsence: { ...plan.longAbsence, away: [...away] } }
}

/**
 * The plan's hours – each person's balance (today, with the plan; the month's carry-over, difference and total), the
 * weeks' Soll/Ist difference, the recorded times, „noch … fehlt“ – and the line „Längere Abwesenheit“ (names and
 * periods): only for a plan editor (`seesHours`), in the print view only with „Stunden mitdrucken“. Everybody else gets
 * only the duties: staff, the tablet's read-only view, the released plan (the persons taken out of the plan are not sent
 * to them at all, so neither are their ids). A plan editor's printout without the hours keeps those ids: the grid leaves
 * the persons out (planWithoutHidden).
 */
export function planHoursFor(plan: MonthPlanDto, seesHours: boolean): MonthPlanDto {
  if (seesHours) return plan
  return {
    ...plan,
    longAbsence: { ...plan.longAbsence, people: [], hidden: plan.admin ? plan.longAbsence.hidden : [] },
    admin: plan.admin && {
      ...plan.admin,
      balances: [],
      weeks: [],
      actuals: {},
      warnings: plan.admin.warnings.filter(warning => warning.type !== 'target_gap'),
    },
  }
}

function monthPlanOf(
  db: Db, viewer: SessionUser, facilityId: number, year: number, month: number, today: IsoDate, eventAudience: EventAudience,
): MonthPlanDto {
  // The draft with its pending changes and warnings with plan.edit; everyone else the latest released plan.
  const isAdmin = can(viewer.permissions, 'plan.edit')
  // Krank, Kind krank, Mutterschutz and Beschäftigungsverbot show alike as „abwesend“ to whoever may not see health
  // data, also in the releases and their changes (the hours and hints below use the real entries).
  const showsProtected = seesProtectedCodes(viewer)
  const releases = loadReleases(db, facilityId, year, month)
    .map(release => (showsProtected ? release : { ...release, data: maskSnapshot(release.data) }))
  const latest = releases.at(-1) ?? null
  if (!isAdmin && !latest) throw new ServiceError(403, 'month_not_released')

  const ownCells = ownCellsOf(db, facilityId)
  const states = releasedStates(db, facilityId, releases)
  const changes = toChangeDtos(changeHistory(states))
  const draft = isAdmin ? buildSnapshot(db, facilityId, year, month) : null
  const shown: SnapshotData = draft ? (showsProtected ? draft : maskSnapshot(draft)) : latest!.data
  const codes = loadCodes(db)

  const pendingChanges: Record<string, PendingChangeDto> = {}
  if (isAdmin && states.length > 0) {
    // Someone who moved away, or the days before someone moved in, are no change of this facility's plan.
    const ownsCell = ownCellFilter(db, facilityId)
    for (const diff of diffCells(states.at(-1)!.cells, ownCells(shown))) {
      const { employeeId, date } = changeFromKey(diff.key)
      if (employeeId !== null && !ownsCell(employeeId, date)) continue
      pendingChanges[diff.key] = { before: diff.before, after: diff.after }
    }
  }

  // Opening hours: a closed weekday suppresses the rules, entered days add the edge warnings (none entered: nothing changes).
  const hours = loadHoursContext(db, facilityId)
  // The appointments the viewer may see (the tablet: only „Alle“ and „Für alle sichtbar“; the plan editor there: as
  // their own account).
  const days = withOpeningHours(
    dayRows(db, facilityId, year, month, shown.days, facilityHolidayRules(db, facilityId), eventAudience), hours,
  )

  const { monthStart, monthEnd } = monthBounds(year, month)
  const staff = loadEmployees(db, facilityId).filter(employee => isEmployedInRange(employee.info, monthStart, monthEnd))
  // „Längere Abwesenheit“, as it is now (also in a released month): who leaves the shown plan, the line below it; duties
  // left in an entered one do not count as present. A plan editor gets the hidden persons with their columns, entries
  // and hints (shown again with „im Plan zeigen“, e.g. to correct a cell or plan work); for everybody else nothing of
  // them is sent, not even the line below the plan (planHoursFor).
  const spans = absenceSpansOf(db, staff)
  const planned = longAbsencePlan(db, viewer, facilityId, staff, shown.entries, year, month, spans)
  const hidden = new Set(isAdmin ? [] : planned.hidden)
  const isShown = (employeeId: number) => !hidden.has(employeeId)
  // „Zählt nicht“ for a duty in an entered long absence only for a plan editor who sees the reason: coverage leaves such a
  // duty out but counts one in a booked Mutterschutz or a full Elternzeit, so for anybody else the marker (and the
  // warning, below) would tell the entered kinds from Mutterschutz/Elternzeit. They see the duty as it is.
  const longAbsence = isAdmin
    ? { ...planned, dutyCells: showsProtected ? planned.dutyCells : [] }
    : { ...planned, cells: cellsOfShown(planned.cells, isShown), dutyCells: [] }
  const awayCells = storedAbsenceCells(db, staff, monthStart, monthEnd, spans)
  // An Urlaub given back („Urlaubstag zurückgeben“) shows „(zurückgegeben)“; the release stays as it is.
  const shownEntries = markReturnedLeave(db, shown.entries.filter(entry => isShown(entry.employeeId)))
  let admin: MonthPlanAdminDto | null = null
  if (isAdmin) {
    const helpers = listHelpers(db, facilityId, year, month)
    admin = {
      ...buildAdminData(
        db, facilityId, staff, helpers, loadClosures(db, facilityId), year, month, today, hours,
        can(viewer.permissions, 'employees.personal'), showsProtected, can(viewer.permissions, 'employees.personal'), spans,
      ),
      pendingChanges,
      releasedEmployees: latest?.data.employees ?? [],
    }
  }
  const parentalLeave = parentalLeavePlanCells(db, viewer, facilityId, staff, year, month)

  return {
    year,
    month,
    facilityName: facilityNameIfSeveral(db, facilityId),
    facilityId,
    facilityNames: facilityNamesFor(db, facilityId, shownEntries),
    release: {
      releasedAt: latest?.releasedAt ?? null,
      releasedBy: latest?.releasedBy ?? null,
      changeCount: Object.keys(changes).length,
      pendingCount: Object.keys(pendingChanges).length,
    },
    days,
    employees: shown.employees.filter(employee => isShown(employee.id)),
    entries: shownEntries,
    groups: shown.groups ?? [],
    attendance: attendanceOf(facilityId, {
      ...shown, entries: shown.entries.filter(entry => !awayCells.has(cellKey(entry.employeeId, entry.date))),
    }, year, month),
    changes: cellsOfShown(changes, isShown),
    templates: loadTemplates(db, facilityId),
    codes: showsProtected ? codes : withoutPrivateCodes(codes),
    // „Krank melden“ for an editor who may not see health data (only Krank, on a day without a private code; entries.ts).
    reportSickCodeId: isAdmin && !showsProtected ? codes.find(code => code.key === 'sick')?.id ?? null : null,
    // A full Elternzeit is marked on the staff's working days without stored entries, as it is now (also in a released
    // month): „Elternzeit“ or „abwesend“ (server/services/parentalLeave.ts).
    parentalLeave: { ...parentalLeave, cells: parentalLeave.cells.filter(key => isShown(Number(key.split('|')[0]))) },
    longAbsence,
    admin: admin && !showsProtected
      // The acknowledgements of the Mutterschutz hints name the rule, the „Im Dienst erkrankt“ markers tell a sickness:
      // neither for whoever sees only „abwesend“ and „Arbeitszeitgrenze überschritten“. Nor „Dienst während längerer
      // Abwesenheit“: it exists only for the entered kinds (see longAbsence.dutyCells above).
      ? {
          ...admin, sickLeaves: {},
          warnings: admin.warnings.filter(warning => warning.type !== 'long_absence_duty'),
          warningAcks: admin.warningAcks.filter(ack => !ack.key.startsWith('maternity|') && !ack.key.startsWith('child_sick_days|')
            && !ack.key.startsWith('long_absence_duty|')),
        }
      : admin,
  }
}

export function getMyPlan(db: Db, viewer: SessionUser, year: number, month: number, today: IsoDate): MyPlanDto {
  if (viewer.employeeId === null) throw new ServiceError(403, 'no_employee')
  const employee = db.select().from(employees).where(eq(employees.id, viewer.employeeId)).get()
  if (!employee) throw new ServiceError(403, 'no_employee')
  // Each plan the person's days come from, as last released: the home plan (without the markers of help-outs
  // elsewhere), then every facility the person helps in that month (only the entries planned there).
  const homeReleases = loadReleases(db, employee.facilityId, year, month)
  const home = homeReleases.at(-1) ?? null
  const sources: { releasedAt: string; entries: MyPlanEntryDto[]; changes: Record<string, ChangeDto[]> }[] = []
  // A duty counting for another group than the home group names it (as the group was called in that release).
  const withGroupName = (facilityId: number, data: StoredRelease['data']) => {
    const names = snapshotGroupNames(db, facilityId)(data)
    return (entry: MyPlanEntryDto): MyPlanEntryDto =>
      (entry.groupId !== null && names[entry.groupId] ? { ...entry, groupName: names[entry.groupId] } : entry)
  }
  if (home) {
    sources.push({
      releasedAt: home.releasedAt,
      entries: ownEntries(employee.facilityId, home.data.entries.filter(entry => entry.employeeId === employee.id))
        .map(withGroupName(employee.facilityId, home.data)),
      changes: toChangeDtos(changeHistory(releasedStates(db, employee.facilityId, homeReleases))),
    })
  }
  const helpFacilities = db.select({ id: facilities.id, name: facilities.name })
    .from(helpOuts)
    .innerJoin(facilities, eq(helpOuts.facilityId, facilities.id))
    .where(and(eq(helpOuts.employeeId, employee.id), eq(helpOuts.year, year), eq(helpOuts.month, month)))
    .orderBy(asc(facilities.name))
    .all()
  for (const facility of helpFacilities) {
    const releases = loadReleases(db, facility.id, year, month)
    const latest = releases.at(-1)
    if (!latest) continue // an unreleased help-out month shows nothing
    sources.push({
      releasedAt: latest.releasedAt,
      entries: latest.data.entries
        .filter(entry => entry.employeeId === employee.id && entry.helpFacilityId === facility.id)
        .map(entry => ({ ...entry, helpFacilityName: facility.name }))
        .map(withGroupName(facility.id, latest.data)),
      changes: toChangeDtos(changeHistory(releasedStates(db, facility.id, releases))),
    })
  }
  if (sources.length === 0) throw new ServiceError(403, 'month_not_released')

  // The person's own plan shows the holidays of their home facility, also on days helping out elsewhere.
  const homeHolidays = facilityHolidayRules(db, employee.facilityId)
  // The person's own full Elternzeit: „Elternzeit“ on its working days (as it is now, no stored entry).
  const { monthStart, monthEnd } = monthBounds(year, month)
  const record = loadEmployee(db, employee.id)!
  const ownLeave = new Set(fullParentalLeaveDates(record.info, monthStart, monthEnd))
  // The person's own long absence: „Längere Abwesenheit“ on its working days without an entry (no reason).
  const ownAbsence = ownLongAbsenceDates(db, record, monthStart, monthEnd)
  // „Urlaub nur an Schließtagen“: a closure in „Schließtag“ mode does not free the person (closureFor), it is a working day.
  const homeClosures = loadClosures(db, employee.facilityId)
  const closureWorkday = (date: IsoDate) => closureOn(homeClosures, date) !== null && closureFor(record, homeClosures, date) === null
  const audience = eventAudienceOf(db, viewer)
  // One day, one plan: when two releases disagree (one is not re-released yet), the newer release wins.
  const shownOn = (date: IsoDate) => {
    const candidates = sources.map(source => ({ releasedAt: source.releasedAt, entries: source.entries.filter(entry => entry.date === date) }))
      .filter(candidate => candidate.entries.length > 0)
    return candidates.reduce<(typeof candidates)[number] | null>(
      (best, candidate) => (best === null || candidate.releasedAt > best.releasedAt ? candidate : best), null)
  }
  // The own leave requests as hints (open ones; approved ones not yet released), against the codes shown per day.
  const leaveHints = ownLeaveHints(db, record, homeClosures, monthStart, monthEnd,
    date => (shownOn(date)?.entries ?? []).map(entry => entry.codeKey))
  const days: MyPlanDayDto[] = dayRows(db, employee.facilityId, year, month, home?.data.days ?? [], homeHolidays, audience).map((day) => {
    const key = cellKey(employee.id, day.date)
    const newest = shownOn(day.date)
    const leaveHint = leaveHints.get(day.date)
    return {
      ...day,
      entries: markReturnedLeave(db, newest?.entries ?? []),
      // The day's changes from every plan it was in, e.g. a home duty given up before helping out that day.
      changes: sources.flatMap(source => source.changes[key] ?? []).sort((a, b) => a.changedAt.localeCompare(b.changedAt)),
      ...(ownLeave.has(day.date) ? { parentalLeave: true } : {}),
      ...(day.closureLabel !== null && closureWorkday(day.date) ? { closureWorkday: true } : {}),
      // Also beside leave on such a day: it uses no leave there (§ 9 BUrlG).
      ...(ownAbsence.has(day.date) && (!newest || newest.entries.every(entry => entry.codeKey !== null && LEAVE_KEYS.includes(entry.codeKey)))
        ? { longAbsence: true }
        : {}),
      ...(leaveHint ? { leaveHint } : {}),
    }
  })
  const homeGroup = employee.groupId === null ? undefined : groupNames(db, employee.facilityId)[employee.groupId]
  return {
    year,
    month,
    employee: { id: employee.id, name: employee.name, shortName: employee.shortName },
    homeGroupName: homeGroup ?? null,
    // The home plan's release; a month only released where the person helps out has none.
    release: {
      releasedAt: home?.releasedAt ?? null,
      releasedBy: home?.releasedBy ?? null,
      changeCount: days.filter(day => day.changes.length > 0).length,
      pendingCount: 0,
    },
    days,
  }
}
