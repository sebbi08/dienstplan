import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, or } from 'drizzle-orm'
import { closureFor } from '../../shared/domain/closureOnlyLeave'
import { dutiesToClear } from '../../shared/domain/clearDuties'
import { addDays, isValidIsoDate, todayIso, weekday } from '../../shared/domain/dates'
import { describeEntry } from '../../shared/domain/describe'
import { isHolidayIn } from '../../shared/domain/holidays'
import { isProtectedCode, PRIVATE_CODE_KEYS, PROTECTED_CODE_KEYS } from '../../shared/domain/maternity'
import { longAbsenceOn } from '../../shared/domain/longAbsence'
import { careFixedOn } from '../../shared/domain/openingHours'
import { type EmploymentInfo, isEmployedOn, isWorkday, MONDAY_TO_FRIDAY } from '../../shared/domain/targets'
import type { TimeSpan } from '../../shared/domain/time'
import type { CodeKey, DomainEntry, EntryKind, IsoDate } from '../../shared/domain/types'
import { isTargetGapCode, TARGET_GAP_CODES } from '../../shared/domain/warnings'
import {
  isTemplateWeekend, planEntryColor, TEMPLATE_INFO_MAX, TEMPLATE_WEEKDAYS, templateCellConflict,
} from '../../shared/domain/weekTemplates'
import type {
  ColorKey, DayTemplateApplyMode, DayTemplateApplyResult, DayTemplateSkipReason, SessionUser, TemplateKind, WeekTemplateApplyResult,
  WeekTemplateCoverageDto, WeekTemplateDetailDto, WeekTemplateDto,
  WeekTemplateEntryDto, WeekTemplateInfo, WeekTemplateInput, WeekTemplateStaffDto, WeekTemplateUseDto,
} from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  absenceCodes, dayNotes, employees, entries, shiftTemplates, weekTemplateEntries, weekTemplateInfos, weekTemplateMarks, weekTemplates,
  weekTemplateUses,
} from '../db/schema'
import { ServiceError } from '../lib/errors'
import { logChange } from './changeLog'
import { dayConflict, describeCellAt, dropStaleSickLeave, resolveEntry, setDayNote } from './entries'
import { assertGroup, groupNames } from './groups'
import { assertClosureOnlyLeave, closureOnlyChecks } from './leave'
import { loadHoursContext } from './openingHours'
import { loadClosures, loadCodes, loadCoverageRules, loadEmployees, loadEntries } from './queries'

/** A template covers Monday to Sunday. */
const WEEKDAYS = TEMPLATE_WEEKDAYS

function requireName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new ServiceError(400, 'name_required')
  return trimmed
}

function requireMonday(weekStart: IsoDate): void {
  if (!isValidIsoDate(weekStart) || weekday(weekStart) !== 0) throw new ServiceError(400, 'not_a_monday')
}

/** The days a template of the kind holds: Monday–Sunday for a week, the one day (weekday 0) of a Tagesvorlage. */
const daysOf = (kind: TemplateKind): number => (kind === 'day' ? 1 : WEEKDAYS)

/**
 * The facility's template (of the kind, when given); another facility's id gives week_template_not_found, and so does a
 * Tagesvorlage where a week template is wanted; a week template where a Tagesvorlage is wanted gives day_template_not_found.
 */
function requireTemplate(db: Db, facilityId: number, id: number, kind?: TemplateKind) {
  const template = db.select().from(weekTemplates)
    .where(and(eq(weekTemplates.id, id), eq(weekTemplates.facilityId, facilityId))).get()
  if (!template || (kind !== undefined && template.kind !== kind)) {
    throw new ServiceError(404, kind === 'day' ? 'day_template_not_found' : 'week_template_not_found')
  }
  return template
}

type SavedTimes = Pick<typeof weekTemplateEntries.$inferSelect, 'start' | 'end' | 'breakStart' | 'breakEnd'>

/** True when a saved shift still has the current times of its service (Dienst), so its short label still fits. */
function isCurrent(entry: SavedTimes, shift: typeof shiftTemplates.$inferSelect | null | undefined): boolean {
  return !!shift && shift.start === entry.start && shift.end === entry.end
    && shift.breakStart === entry.breakStart && shift.breakEnd === entry.breakEnd
}

/**
 * Mutterschutz and Beschäftigungsverbot (health data, server/lib/protectedCodes.ts) never belong in a template: templates
 * are for regular duties. Saving a week and the editor never take them; a template row holding one anyway (e.g. from an
 * old database) is neither shown nor written into the plan.
 */
function protectedCodeIds(db: Db): Set<number> {
  return new Set(db.select({ id: absenceCodes.id }).from(absenceCodes).where(inArray(absenceCodes.key, [...PROTECTED_CODE_KEYS])).all()
    .map(row => row.id))
}

/** The template's entries with their code and service (Dienst), by weekday and start; never a protected code. */
function templateRows(db: Db, templateId: number) {
  return templateRowsWithProtected(db, templateId).filter(row => !isProtectedCode(row.code?.key as CodeKey | undefined))
}

function templateRowsWithProtected(db: Db, templateId: number) {
  return db.select({ entry: weekTemplateEntries, code: absenceCodes, shift: shiftTemplates })
    .from(weekTemplateEntries)
    .leftJoin(absenceCodes, eq(weekTemplateEntries.absenceCodeId, absenceCodes.id))
    .leftJoin(shiftTemplates, eq(weekTemplateEntries.shiftTemplateId, shiftTemplates.id))
    .where(eq(weekTemplateEntries.weekTemplateId, templateId))
    .orderBy(asc(weekTemplateEntries.weekday), asc(weekTemplateEntries.start), asc(weekTemplateEntries.id))
    .all()
}

function toDto(db: Db, template: typeof weekTemplates.$inferSelect): WeekTemplateDto {
  const rows = templateRows(db, template.id)
  const preview = loadEmployees(db, template.facilityId).flatMap((employee) => {
    const own = rows.filter(row => row.entry.employeeId === employee.id)
    if (own.length === 0) return []
    const days = Array.from({ length: daysOf(template.kind) }, (_, day) => own.filter(row => row.entry.weekday === day)
      .map(({ entry, code, shift }) => ((entry.kind === 'shift' && isCurrent(entry, shift) && shift?.shortLabel) || describeEntry(entry, code?.label ?? null, code?.creditMode ?? null))
        + (entry.homeOffice ? ' (Homeoffice)' : ''))
      .join(' + '))
    return [{ employeeId: employee.id, name: employee.name, days }]
  })
  return {
    id: template.id, name: template.name, kind: template.kind, groupId: template.groupId, updatedAt: template.updatedAt, rows: preview,
  }
}

/** The facility's week templates, or (kind 'day') its Tagesvorlagen, by name. */
export function listWeekTemplates(db: Db, facilityId: number, kind: TemplateKind = 'week'): WeekTemplateDto[] {
  return db.select().from(weekTemplates).where(and(eq(weekTemplates.facilityId, facilityId), eq(weekTemplates.kind, kind))).all()
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map(template => toDto(db, template))
}

/**
 * The template with its entries for its editor, shown like plan entries. A shift whose service (Dienst) has other
 * times by now comes as a special shift with the saved times (as applyWeekTemplate writes it), so saving the editor
 * keeps exactly those times.
 */
function detailOf(db: Db, template: typeof weekTemplates.$inferSelect): WeekTemplateDetailDto {
  const entries = templateRows(db, template.id).map(({ entry, code, shift }): WeekTemplateEntryDto => {
    const current = entry.kind !== 'shift' || isCurrent(entry, shift)
    const kind = current ? entry.kind : 'special'
    const span = { start: entry.start, end: entry.end, breakStart: entry.breakStart, breakEnd: entry.breakEnd }
    return {
      id: entry.id, employeeId: entry.employeeId, date: '', weekday: entry.weekday, kind,
      codeKey: (code?.key ?? null) as CodeKey | null, creditMode: kind === 'code' ? (code?.creditMode ?? 'none') : 'timed',
      ...span, countsAsStaff: entry.countsAsStaff, templateId: current ? entry.shiftTemplateId : null,
      codeId: entry.absenceCodeId, note: entry.note,
      label: describeEntry({ kind, start: entry.start, end: entry.end }, code?.label ?? null, code?.creditMode ?? null),
      shortLabel: kind === 'shift' ? (shift?.shortLabel || null) : null,
      color: planEntryColor({ kind, countsAsStaff: entry.countsAsStaff }, (code?.color ?? null) as ColorKey | null),
      helpFacilityId: null, groupId: null, homeOffice: entry.homeOffice,
    }
  })
  const ids = [...new Set(entries.map(entry => entry.employeeId))]
  const people = ids.length === 0 ? [] : db.select({ id: employees.id, name: employees.name }).from(employees)
    .where(inArray(employees.id, ids)).orderBy(asc(employees.sortOrder), asc(employees.name)).all()
  return {
    id: template.id, name: template.name, kind: template.kind, groupId: template.groupId, updatedAt: template.updatedAt, entries,
    infos: infosOf(db, template.id), people,
  }
}

/** One template of the facility with its entries (another facility's id gives week_template_not_found). */
export function getWeekTemplate(db: Db, facilityId: number, id: number): WeekTemplateDetailDto {
  return detailOf(db, requireTemplate(db, facilityId, id))
}

/**
 * The staff a template can plan: the facility's own employees who have not left by today (no helpers), with the
 * contract valid today (the first one when it starts later).
 */
export function weekTemplateStaff(db: Db, facilityId: number, today: IsoDate): WeekTemplateStaffDto[] {
  return loadEmployees(db, facilityId)
    .filter(employee => employee.leftOn === null || employee.leftOn >= today)
    .map((employee) => {
      const { hours } = employee.info
      const period = hours.filter(candidate => candidate.validFrom <= today).at(-1) ?? hours[0]
      return {
        id: employee.id, name: employee.name, shortName: employee.shortName, groupId: employee.groupId,
        weeklyMinutes: period?.weeklyMinutes ?? null, workdays: period?.workdays ?? MONDAY_TO_FRIDAY,
      }
    })
}

/**
 * What the editor checks a template against, loaded as the plan's warnings load it (plan.ts): the facility's active
 * Pflichtdienste, a group rule with its group's name, and the opening hours the warnings use (loadHoursContext). A
 * template has no dates: the „Betreuung nur bis“ times count as they apply `today` (careFixedOn).
 */
export function weekTemplateCoverage(db: Db, facilityId: number, today: IsoDate = todayIso()): WeekTemplateCoverageDto {
  const names = groupNames(db, facilityId)
  const rules = loadCoverageRules(db, facilityId)
    .map(rule => rule.groupId === null ? rule : { ...rule, groupName: names[rule.groupId] ?? '' })
  const hours = loadHoursContext(db, facilityId)
  return {
    rules,
    hours: {
      facility: hours.facility === null ? null : careFixedOn(hours.facility, today),
      groups: hours.groups.map(group => ({ ...group, hours: careFixedOn(group.hours, today) })),
    },
  }
}

/**
 * Checks a template from the editor with the rules of saving a week: a name, a group of the facility, at least one
 * entry; each entry on Monday–Sunday (invalid_weekday), for the facility's own staff (a group template: the group's
 * members; employee_not_found otherwise), resolved like a plan entry (service of the facility, valid times, home-office
 * mark only on working time) and only of the kinds a saved week keeps: shifts, special shifts, breaks, VZ and Büro
 * (template_entry_not_allowed for Urlaub, Krank, Schließtag …). A whole Büro/VZ day without times is allowed: filling
 * a week only writes working days of the employee, where it has a daily target. Each cell (employee and weekday) must
 * keep the plan's rules (templateCellConflict); a refusal names it ({ employeeId, weekday, name }). A shift or special
 * shift keeps the countsAsStaff the editor sends (what it opened); missing, it is resolved like in the plan.
 */
function resolveTemplate(db: Db, facilityId: number, input: WeekTemplateInput, kind: TemplateKind) {
  // A Tagesvorlage has its one day on weekday 0: any other weekday gives invalid_weekday too.
  const days = daysOf(kind)
  const name = requireName(input.name)
  const groupId = input.groupId ?? null
  assertGroup(db, facilityId, groupId)
  if (input.entries.length === 0) throw new ServiceError(400, 'template_empty')
  const staff = new Map(loadEmployees(db, facilityId)
    .filter(employee => groupId === null || employee.groupId === groupId)
    .map(employee => [employee.id, employee]))
  const codes = new Map(loadCodes(db).map(code => [code.id, code]))
  const rows = input.entries.map(({ employeeId, weekday: day, countsAsStaff: givenCounts, ...entryInput }) => {
    if (!Number.isInteger(day) || day < 0 || day >= days) throw new ServiceError(400, 'invalid_weekday')
    if (!staff.has(employeeId)) throw new ServiceError(400, 'employee_not_found')
    const values = resolveEntry(db, facilityId, entryInput)
    const code = values.absenceCodeId == null ? undefined : codes.get(values.absenceCodeId)
    // Only VZ and Büro: never Urlaub, Krank or the protected codes (Mutterschutz, Beschäftigungsverbot).
    if (values.kind === 'code' && (!isTargetGapCode(code?.key ?? null) || isProtectedCode(code?.key))) {
      throw new ServiceError(400, 'template_entry_not_allowed')
    }
    // The editor keeps a duty's mark as opened (e.g. a changed HK shift, now a special shift, still not counting).
    const isDuty = values.kind === 'shift' || values.kind === 'special'
    const countsAsStaff = isDuty && givenCounts !== undefined ? givenCounts : (values.countsAsStaff ?? true)
    return {
      employeeId, weekday: day, kind: values.kind, shiftTemplateId: values.shiftTemplateId ?? null,
      absenceCodeId: values.absenceCodeId ?? null, start: values.start ?? null, end: values.end ?? null,
      breakStart: values.breakStart ?? null, breakEnd: values.breakEnd ?? null, countsAsStaff,
      note: values.note ?? null, homeOffice: values.homeOffice ?? false, code,
    }
  })
  for (const cell of Map.groupBy(rows, row => `${row.employeeId}:${row.weekday}`).values()) {
    const day = cell.map((row): DomainEntry => ({
      employeeId: row.employeeId, date: '', kind: row.kind, codeKey: row.code?.key ?? null,
      creditMode: row.kind === 'code' ? (row.code?.creditMode ?? 'none') : 'timed',
      start: row.start, end: row.end, breakStart: row.breakStart, breakEnd: row.breakEnd, countsAsStaff: row.countsAsStaff,
    }))
    const conflict = templateCellConflict(day)
    if (conflict) {
      const { employeeId, weekday: refusedDay } = cell[0]!
      // A Tagesvorlage's refusal says so (kind), so the message names its one day „Tag“, not „Montag“.
      throw new ServiceError(400, conflict, {
        employeeId, weekday: refusedDay, name: staff.get(employeeId)!.name, ...(kind === 'day' ? { kind } : {}),
      })
    }
  }
  // Info 1 / Info 2 are the facility's day notes: only a template for the whole facility keeps them (a group template
  // none, also when it becomes one).
  const infos = groupId !== null ? [] : input.infos === undefined ? undefined : resolveInfos(input.infos, days)
  return { name, groupId, rows: rows.map(({ code: _code, ...row }) => row), infos }
}

/**
 * The editor's Info 1 / Info 2 texts as stored: trimmed, a weekday with both empty left out. A weekday outside the
 * template's days (Monday–Sunday, a Tagesvorlage only 0) gives invalid_weekday, the same weekday twice invalid_input, a
 * text longer than the plan's info field info_too_long.
 */
function resolveInfos(infos: WeekTemplateInfo[], days: number = WEEKDAYS): WeekTemplateInfo[] {
  const seen = new Set<number>()
  const rows: WeekTemplateInfo[] = []
  for (const { weekday: day, info1: first, info2: second } of infos) {
    if (!Number.isInteger(day) || day < 0 || day >= days) throw new ServiceError(400, 'invalid_weekday')
    if (seen.has(day)) throw new ServiceError(400, 'invalid_input')
    seen.add(day)
    const info1 = first.trim()
    const info2 = second.trim()
    if (info1.length > TEMPLATE_INFO_MAX || info2.length > TEMPLATE_INFO_MAX) throw new ServiceError(400, 'info_too_long')
    if (info1 || info2) rows.push({ weekday: day, info1, info2 })
  }
  return rows.sort((a, b) => a.weekday - b.weekday)
}

/** Replaces the template's Info 1 / Info 2 texts. */
function writeInfos(db: Db, weekTemplateId: number, infos: WeekTemplateInfo[]): void {
  db.delete(weekTemplateInfos).where(eq(weekTemplateInfos.weekTemplateId, weekTemplateId)).run()
  if (infos.length > 0) db.insert(weekTemplateInfos).values(infos.map(info => ({ ...info, weekTemplateId }))).run()
}

/** The template's Info 1 / Info 2 texts, by weekday. */
function infosOf(db: Db, weekTemplateId: number): WeekTemplateInfo[] {
  return db.select({ weekday: weekTemplateInfos.weekday, info1: weekTemplateInfos.info1, info2: weekTemplateInfos.info2 })
    .from(weekTemplateInfos).where(eq(weekTemplateInfos.weekTemplateId, weekTemplateId)).orderBy(asc(weekTemplateInfos.weekday)).all()
}

/** A name another template of the facility uses (other than `exceptId`) gives name_taken. */
function assertNameFree(db: Db, facilityId: number, name: string, exceptId: number | null): void {
  const taken = db.select({ id: weekTemplates.id }).from(weekTemplates)
    .where(and(eq(weekTemplates.facilityId, facilityId), eq(weekTemplates.name, name))).get()
  if (taken && taken.id !== exceptId) throw new ServiceError(409, 'name_taken')
}

/**
 * Creates a template (input.kind 'day': a Tagesvorlage) from the editor's entries (checked like resolveTemplate); unlike
 * saving a week, an existing name is never replaced (name_taken).
 */
export function createWeekTemplate(db: Db, facilityId: number, input: WeekTemplateInput, now: Date = new Date()): WeekTemplateDetailDto {
  const kind = input.kind ?? 'week'
  const { name, groupId, rows, infos } = resolveTemplate(db, facilityId, input, kind)
  return db.transaction((tx) => {
    assertNameFree(tx, facilityId, name, null)
    const template = tx.insert(weekTemplates).values({ facilityId, name, groupId, kind, updatedAt: now.toISOString() }).returning().get()
    tx.insert(weekTemplateEntries).values(rows.map(row => ({ ...row, weekTemplateId: template.id }))).run()
    writeInfos(tx, template.id, infos ?? [])
    return detailOf(tx, template)
  })
}

/**
 * Replaces name, scope and all entries of a template with the editor's (checked like resolveTemplate); nothing changes
 * when anything is refused. The plan weeks marked with it keep their mark, unless its scope changed: they were filled
 * for another group (or the whole facility), so their marks go.
 */
export function replaceWeekTemplate(
  db: Db, facilityId: number, id: number, input: WeekTemplateInput, now: Date = new Date(),
): WeekTemplateDetailDto {
  // A Tagesvorlage stays one (input.kind is ignored).
  const before = requireTemplate(db, facilityId, id)
  const { name, groupId, rows, infos } = resolveTemplate(db, facilityId, input, before.kind)
  return db.transaction((tx) => {
    assertNameFree(tx, facilityId, name, id)
    const template = tx.update(weekTemplates).set({ name, groupId, updatedAt: now.toISOString() })
      .where(eq(weekTemplates.id, id)).returning().get()
    tx.delete(weekTemplateEntries).where(eq(weekTemplateEntries.weekTemplateId, id)).run()
    tx.insert(weekTemplateEntries).values(rows.map(row => ({ ...row, weekTemplateId: id }))).run()
    if (infos !== undefined) writeInfos(tx, id, infos)
    if (before.groupId !== groupId) tx.delete(weekTemplateMarks).where(eq(weekTemplateMarks.weekTemplateId, id)).run()
    return detailOf(tx, template)
  })
}

/**
 * Saves Monday–Sunday of the week starting at weekStart as a template: shifts, special shifts, breaks, VZ and Büro,
 * with their home-office mark (filling a week writes it again).
 * One-off entries (Urlaub, Krank, Fortbildung …) are left out. Only the facility's staff count (not its helpers, and not
 * their help-out days elsewhere). A group template (groupId set) keeps only the duties of the group's current members
 * that count for the group, so duties moved to another group stay out; they are stored without group, being home-group
 * duties. An existing template of the same name for the same group (or the whole facility) is replaced; a name that
 * another template of the facility uses gives name_taken.
 */
export function saveWeekTemplate(
  db: Db, facilityId: number, input: { name: string; weekStart: IsoDate; groupId?: number | null }, now: Date = new Date(),
): WeekTemplateDto {
  requireMonday(input.weekStart)
  return saveFromPlan(db, facilityId, 'week', input.name, input.groupId ?? null, input.weekStart, now)
}

/**
 * Saves one plan day as a Tagesvorlage („Als Tagesvorlage speichern“ in the day overview): the same duties as saving a
 * week (see saveWeekTemplate), with Info 1 / Info 2 of the day for a template of the whole facility, all on weekday 0.
 * Nothing to save gives empty_day. An existing Tagesvorlage of the same name for the same group (or the whole facility)
 * is replaced; a name another template of the facility (also a week template) uses gives name_taken.
 */
export function saveDayTemplate(
  db: Db, facilityId: number, input: { name: string; date: IsoDate; groupId?: number | null }, now: Date = new Date(),
): WeekTemplateDto {
  if (!isValidIsoDate(input.date)) throw new ServiceError(400, 'invalid_date')
  return saveFromPlan(db, facilityId, 'day', input.name, input.groupId ?? null, input.date, now)
}

/** Saving a plan week (from its Monday) or a plan day as a template of the kind (see saveWeekTemplate, saveDayTemplate). */
function saveFromPlan(
  db: Db, facilityId: number, kind: TemplateKind, rawName: string, groupId: number | null, from: IsoDate, now: Date,
): WeekTemplateDto {
  const name = requireName(rawName)
  assertGroup(db, facilityId, groupId)
  const to = addDays(from, daysOf(kind) - 1)
  /** The template weekday of a plan date: Monday = 0 … Sunday = 6 in a week, always 0 in a Tagesvorlage. */
  const dayOf = (date: IsoDate) => (kind === 'day' ? 0 : weekday(date))
  const members = new Set(loadEmployees(db, facilityId).filter(employee => employee.groupId === groupId).map(employee => employee.id))
  // The facility's plan without its helpers (helpFacilityId set) and without its staff's help-outs elsewhere.
  const taken = loadEntries(db, { from, to, planFacilityId: facilityId })
    .filter(entry => entry.helpFacilityId === null)
    // Only VZ and Büro of the codes: never one-off absences, never Mutterschutz or Beschäftigungsverbot.
    .filter(entry => entry.kind !== 'code' || (entry.codeKey !== null && TARGET_GAP_CODES.includes(entry.codeKey) && !isProtectedCode(entry.codeKey)))
    // A member's duty counts for the group unless it was moved to another one (the home group is stored as none).
    .filter(entry => groupId === null || (members.has(entry.employeeId) && (entry.groupId ?? groupId) === groupId))
  // A break stays only inside a duty that is taken (not one of a duty for another group a group template leaves out).
  const held = new Set([...Map.groupBy(taken, entry => `${entry.employeeId}:${entry.date}`).values()].flatMap(withoutStrayBreaks))
  const working = taken.filter(entry => held.has(entry))
  if (working.length === 0) throw new ServiceError(400, kind === 'day' ? 'empty_day' : 'empty_week')

  return db.transaction((tx) => {
    const updatedAt = now.toISOString()
    const existing = tx.select().from(weekTemplates)
      .where(and(eq(weekTemplates.facilityId, facilityId), eq(weekTemplates.name, name))).get()
    if (existing && (existing.groupId !== groupId || existing.kind !== kind)) throw new ServiceError(409, 'name_taken')
    const template = existing
      ? tx.update(weekTemplates).set({ updatedAt }).where(eq(weekTemplates.id, existing.id)).returning().get()
      : tx.insert(weekTemplates).values({ facilityId, name, groupId, kind, updatedAt }).returning().get()
    tx.delete(weekTemplateEntries).where(eq(weekTemplateEntries.weekTemplateId, template.id)).run()
    tx.insert(weekTemplateEntries).values(working.map(entry => ({
      weekTemplateId: template.id, employeeId: entry.employeeId, weekday: dayOf(entry.date), kind: entry.kind,
      shiftTemplateId: entry.templateId, absenceCodeId: entry.codeId, start: entry.start, end: entry.end,
      breakStart: entry.breakStart, breakEnd: entry.breakEnd, countsAsStaff: entry.countsAsStaff, note: entry.note,
      homeOffice: entry.homeOffice,
    }))).run()
    // Info 1 / Info 2 per day: the facility's day notes, so only for a template of the whole facility.
    const notes = groupId !== null ? [] : tx.select().from(dayNotes).where(and(
      eq(dayNotes.facilityId, facilityId), gte(dayNotes.date, from), lte(dayNotes.date, to),
    )).all()
    writeInfos(tx, template.id, resolveInfos(notes.map(note => ({ weekday: dayOf(note.date), info1: note.info1, info2: note.info2 }))))
    // Only weeks carry a template's name in the plan (its week row).
    if (kind === 'week') markWeek(tx, template, from)
    return toDto(tx, template)
  })
}

/** Template names are unique per facility. */
export function renameWeekTemplate(db: Db, facilityId: number, id: number, newName: string): void {
  requireTemplate(db, facilityId, id)
  const name = requireName(newName)
  const taken = db.select().from(weekTemplates)
    .where(and(eq(weekTemplates.facilityId, facilityId), eq(weekTemplates.name, name), ne(weekTemplates.id, id))).get()
  if (taken) throw new ServiceError(409, 'name_taken')
  db.update(weekTemplates).set({ name }).where(eq(weekTemplates.id, id)).run()
}

export function deleteWeekTemplate(db: Db, facilityId: number, id: number): void {
  requireTemplate(db, facilityId, id)
  db.delete(weekTemplates).where(eq(weekTemplates.id, id)).run()
}

/**
 * „Vorlage einsetzen“: copies the template into the week starting at weekStart, for the facility's own staff only (a
 * group template: only the group's current members; 'gone' otherwise). Each person's template day is written cell by
 * cell as a Tagesvorlage writes its day (applyTemplateCell), in the chosen mode:
 * - 'fill' („Nur leere Felder füllen“, the default): only an empty day of the person is filled; nothing is overwritten;
 * - 'replace' („Dienste ersetzen“): the day's duties (as „Nur Dienste löschen“; a group template only those counting for
 *   its group) give way to the template's; absences, closures, help-outs elsewhere, Arzt and what a Termin entered stay.
 * A day of the week the template has nothing for a person stays untouched in both modes. A day is only written on one
 * of the person's working days (employed, contract day, no public holiday) outside any closure. Saturday and Sunday hold
 * entries only where the template has some (older templates have none): they are written on any day the employee is
 * employed, outside public holidays and closures, also off the contract days (weekend duties are planned extra) – except
 * a whole Büro/VZ day, which needs a contract day (a daily target to credit, as the plan refuses it otherwise). Urlaub an
 * old template still holds goes beyond the counted entitlement of someone with „Urlaub nur an Schließtagen“: the whole
 * apply is refused (400 closure_only_template, like closure_only_leave). The result names the skipped days by person,
 * date and reason (by the facility's order of its staff, then date), and counts the days whose duties already were the
 * template's ('replace': left as they are, 'unchanged').
 */
export function applyWeekTemplate(
  db: Db, actor: SessionUser, facilityId: number, id: number, weekStart: IsoDate, mode: DayTemplateApplyMode = 'fill',
  now: Date = new Date(),
): WeekTemplateApplyResult {
  requireMonday(weekStart)
  const template = requireTemplate(db, facilityId, id, 'week')
  // A protected code (Mutterschutz, Beschäftigungsverbot) in an old template is never written into the plan.
  const protectedIds = protectedCodeIds(db)
  const rows = db.select().from(weekTemplateEntries).where(eq(weekTemplateEntries.weekTemplateId, id))
    .orderBy(asc(weekTemplateEntries.start), asc(weekTemplateEntries.id)).all()
    .filter(row => row.absenceCodeId === null || !protectedIds.has(row.absenceCodeId))
  // Employees who have since moved to another facility (or, for a group template, to another group) are skipped.
  const { staff, order, nameOf } = templatePeople(db, facilityId, template.groupId, rows)
  const groups = [...Map.groupBy(rows, row => `${row.employeeId}:${row.weekday}`).values()]
    .sort((a, b) => (order.get(a[0]!.employeeId) ?? Infinity) - (order.get(b[0]!.employeeId) ?? Infinity)
      || a[0]!.employeeId - b[0]!.employeeId || a[0]!.weekday - b[0]!.weekday)
  const context = cellContext(db, actor, facilityId, template.groupId, mode, now)
  const result: WeekTemplateApplyResult = { filled: 0, replaced: 0, unchanged: 0, skipped: 0, skippedDays: [], infosKept: [] }
  // An old template may still hold Urlaub (saving filters it out since): for someone with „Urlaub nur an Schließtagen“
  // it is checked like Urlaub entered by hand (closure days are skipped anyway, so it always lies outside a closure).
  const vacationIds = new Set(db.select({ id: absenceCodes.id }).from(absenceCodes).where(eq(absenceCodes.key, 'vacation')).all().map(row => row.id))
  const closureOnly = closureOnlyChecks(db, groups
    .filter(group => group.some(row => row.absenceCodeId !== null && vacationIds.has(row.absenceCodeId)))
    .map(group => ({ employeeId: group[0]!.employeeId, date: addDays(weekStart, group[0]!.weekday) })))

  db.transaction((tx) => {
    const plan = loadPlanCells(tx, facilityId, weekStart, addDays(weekStart, WEEKDAYS - 1), mode)
    for (const group of groups) {
      const { employeeId, weekday: day } = group[0]!
      const date = addDays(weekStart, day)
      const outcome = applyTemplateCell(tx, context, plan, staff.get(employeeId), employeeId, date, group)
      if (outcome === 'filled' || outcome === 'replaced') {
        result.filled += 1
        if (outcome === 'replaced') result.replaced += 1
        continue
      }
      if (outcome === 'unchanged') result.unchanged += 1
      if (outcome === 'unchanged' || outcome === 'nothing') continue
      result.skipped += 1
      result.skippedDays.push({ employeeId, name: nameOf.get(employeeId) ?? '', date, reason: outcome })
    }
    // Refused as a whole (nothing is written): 400 closure_only_template with the person, the year and the days still free.
    try {
      assertClosureOnlyLeave(tx, closureOnly)
    }
    catch (error) {
      if (error instanceof ServiceError && error.code === 'closure_only_leave') throw new ServiceError(400, 'closure_only_template', error.details)
      throw error
    }
    // Info 1 / Info 2: an empty field of the day gets the template's text; a field with another text keeps it and its
    // day is reported (in both modes). Public holidays and closures get them too (they are notes, not duties). Written
    // like a manual edit (setDayNote: change log in a released month, a pending change until the next release). Only a
    // template of the whole facility has infos (an old group template's rows are not written either: the notes are the
    // facility's).
    const kept = new Set<IsoDate>()
    let infosWritten = 0
    for (const info of template.groupId === null ? infosOf(tx, id) : []) {
      const date = addDays(weekStart, info.weekday)
      const filled = fillDayNote(tx, actor, facilityId, date, info, now)
      infosWritten += filled.written
      if (filled.kept) kept.add(date)
    }
    result.infosKept = [...kept].sort()
    // The week's mark and its use (with the fingerprint after writing, for „– danach angepasst“), as soon as anything
    // was written or a replace found days already as in the template.
    if (result.filled > 0 || result.unchanged > 0 || infosWritten > 0) {
      markWeek(tx, template, weekStart)
      recordUse(tx, actor, template, weekStart, context.timestamp)
    }
  })
  return result
}

/**
 * A saved shift whose service (Dienst) was changed or deleted since keeps its saved times as a special shift, so the
 * plan never shows e.g. "F1" with times that are no longer F1's: what to write over the saved row.
 */
function savedTimesKeeper(db: Db, facilityId: number) {
  const shifts = new Map(db.select().from(shiftTemplates).where(eq(shiftTemplates.facilityId, facilityId)).all()
    .map(shift => [shift.id, shift]))
  return (row: SavedTimes & Pick<typeof weekTemplateEntries.$inferSelect, 'kind' | 'shiftTemplateId'>) => {
    if (row.kind !== 'shift') return {}
    const shift = row.shiftTemplateId === null ? undefined : shifts.get(row.shiftTemplateId)
    return isCurrent(row, shift) ? {} : { kind: 'special' as const, shiftTemplateId: null }
  }
}

/**
 * Info 1 / Info 2 of a template day into the plan's day: an empty field gets the template's text, a field with another
 * text keeps it (`kept`). Written like a manual edit (setDayNote: change log in a released month, a pending change until
 * the next release). Public holidays and closures get them too (they are notes, not duties).
 */
function fillDayNote(
  db: Db, actor: SessionUser, facilityId: number, date: IsoDate, info: WeekTemplateInfo, now: Date,
): { written: number; kept: boolean } {
  const current = db.select().from(dayNotes).where(and(eq(dayNotes.facilityId, facilityId), eq(dayNotes.date, date))).get()
  const result = { written: 0, kept: false }
  for (const field of ['info1', 'info2'] as const) {
    const text = info[field]
    const existing = current?.[field] ?? ''
    if (!text || existing === text) continue
    if (existing) {
      result.kept = true
      continue
    }
    setDayNote(db, actor, facilityId, date, field, text, now)
    result.written += 1
  }
  return result
}

/** What writing a template's cells into the plan needs, loaded once per apply (see applyTemplateCell). */
interface CellContext {
  actor: SessionUser
  facilityId: number
  /** The template's group (null = the whole facility): replacing only removes the duties counting for it. */
  templateGroupId: number | null
  mode: DayTemplateApplyMode
  closures: ReturnType<typeof loadClosures>
  codes: Map<number, ReturnType<typeof loadCodes>[number]>
  keepTimesOf: ReturnType<typeof savedTimesKeeper>
  names: ReturnType<typeof groupNames>
  timestamp: string
}

/**
 * The plan cells an apply looks at, loaded once in its transaction (each cell is written at most once, so this never
 * goes stale): every entry of the facility's own staff from `from` to `to` (also a help-out in another facility), and –
 * only when replacing – the ids of the locked ones (closure bookings, what a Termin entered), which „Nur Dienste
 * löschen“ never removes.
 */
interface PlanCells {
  of: (employeeId: number, date: IsoDate) => ReturnType<typeof loadEntries>
  locked: Set<number>
}

function loadPlanCells(tx: Db, facilityId: number, from: IsoDate, to: IsoDate, mode: DayTemplateApplyMode): PlanCells {
  const byCell = Map.groupBy(loadEntries(tx, { from, to, homeFacilityId: facilityId }), entry => `${entry.employeeId}:${entry.date}`)
  const locked = mode === 'fill' ? new Set<number>() : new Set(tx.select({ id: entries.id }).from(entries)
    .innerJoin(employees, eq(entries.employeeId, employees.id))
    .where(and(
      eq(employees.facilityId, facilityId), gte(entries.date, from), lte(entries.date, to),
      or(isNotNull(entries.closureId), isNotNull(entries.calendarEventId)),
    )).all().map(row => row.id))
  return { of: (employeeId, date) => byCell.get(`${employeeId}:${date}`) ?? [], locked }
}

type TimedRow = { kind: EntryKind; start: number | null; end: number | null }

/**
 * A cell's rows without an extra break no working entry of the cell holds, e.g. the break of a duty for another group
 * that a group template left out (the plan only keeps a break inside a working entry).
 */
function withoutStrayBreaks<T extends TimedRow>(cell: T[]): T[] {
  return cell.filter(row => row.kind !== 'break' || row.start === null || row.end === null
    || cell.some(other => other.kind !== 'break' && other.start !== null && other.end !== null
      && other.start <= row.start! && row.end! <= other.end))
}

/** The same duties: kind, service, code, times, break and countsAsStaff (not the note, home office or group). */
const dutyKey = (row: TimedRow & {
  shiftTemplateId: number | null; absenceCodeId: number | null; breakStart: number | null; breakEnd: number | null; countsAsStaff: boolean
}) => JSON.stringify([row.kind, row.shiftTemplateId, row.absenceCodeId, row.start, row.end, row.breakStart, row.breakEnd, row.countsAsStaff])

/**
 * Writes one template cell (the template's rows of one person for one weekday) into the plan on `date`, as „Tagesvorlage
 * einsetzen“ and „Vorlage einsetzen“ (a week, applyWeekTemplate) do it. A template break that none of the cell's own
 * working entries holds is left out (withoutStrayBreaks); nothing left gives 'nothing'. `employee` is the person as the
 * facility's staff (a group template: a member of its group); missing gives 'gone'. Skipped: an entered long absence
 * ('absent'), no day to fill ('day_off', fillsDay: not employed, no contract day on Monday–Friday, public holiday, full
 * Elternzeit; Saturday/Sunday for anyone employed, a whole Büro/VZ day only on a contract day), a closure ('closure'), a
 * day helping out in another facility ('elsewhere'), a private code (Krank, Kind krank, Mutterschutz,
 * Beschäftigungsverbot) or any whole-day code but VZ/Büro in the cell ('absent': Urlaub, Fortbildung, Schule,
 * Sonderurlaub …). Then by mode:
 * - 'fill' („Nur leere Felder füllen“): only an empty cell is filled ('occupied' otherwise);
 * - 'replace' („Dienste ersetzen“): the cell's duties as „Nur Dienste löschen“ removes them (dutiesToClear: shifts,
 *   special shifts, breaks, VZ/Büro; for a group template only those counting for its group) give way to the template's.
 *   Duties that already are the template's (dutyKey) stay as they are, with their note, home office and group
 *   ('unchanged'). Timed codes (Arzt, what a Termin entered …) and locked entries stay; one of them inside the
 *   template's working time leaves the person alone ('doctor_overlap' for Arzt, 'entry_overlap' otherwise; nothing is
 *   cut), and so does any other clash with what stays (e.g. a duty for another group: 'conflict').
 * A written cell is logged like the plan logs it (a released month shows it as changed) and, without duty left, loses
 * its „Im Dienst erkrankt“ marker (dropStaleSickLeave). Returns the reason it was skipped, 'nothing', 'unchanged', or
 * 'filled' / 'replaced' (duties of the cell were removed).
 */
function applyTemplateCell(
  tx: Db, context: CellContext, plan: PlanCells, employee: ReturnType<typeof loadEmployees>[number] | undefined,
  employeeId: number, date: IsoDate, group: (typeof weekTemplateEntries.$inferSelect)[],
): DayTemplateSkipReason | 'filled' | 'replaced' | 'unchanged' | 'nothing' {
  const { actor, facilityId, templateGroupId, mode, closures, codes, keepTimesOf, names, timestamp } = context
  const written = withoutStrayBreaks(group.map(({ id: _id, weekTemplateId: _template, weekday: _day, ...values }) => ({
    ...values, ...keepTimesOf(values),
  })))
  if (written.length === 0) return 'nothing'
  if (!employee) return 'gone'
  if (longAbsenceOn(employee.info.longAbsences, date)) return 'absent'
  // Saturday/Sunday for anyone employed (a whole Büro/VZ day only on a contract day).
  if (!fillsDay(employee.info, date, weekday(date), written)) return 'day_off'
  if (closureFor(employee, closures, date)) return 'closure'
  // Every entry of the person that day, also a help-out in another facility.
  const current = plan.of(employeeId, date)
  if (current.some(entry => entry.helpFacilityId !== null)) return 'elsewhere'
  // Absent: Krank, Kind krank, Mutterschutz, Beschäftigungsverbot always (whoever may not see them learns nothing more
  // than „abwesend“), any other code but VZ/Büro when it is a whole day (Urlaub, Fortbildung, Schule …). A timed one
  // (Arzt, a Termin's Fortbildung 13–14 …) stays in the cell.
  if (current.some(entry => PRIVATE_CODE_KEYS.includes(entry.codeKey as CodeKey)
    || (entry.kind === 'code' && !isTargetGapCode(entry.codeKey) && (entry.start === null || entry.end === null)))) {
    return 'absent'
  }
  if (mode === 'fill' && current.length > 0) return 'occupied'
  const duties = mode === 'replace' ? dutiesToClear(current, employee.groupId, templateGroupId, entry => plan.locked.has(entry.id)) : []
  if (duties.length > 0 && duties.length === written.length) {
    const same = duties.map(entry => dutyKey({ ...entry, shiftTemplateId: entry.templateId, absenceCodeId: entry.codeId })).sort()
    if (written.map(dutyKey).sort().every((key, index) => key === same[index])) return 'unchanged'
  }
  const kept = current.filter(entry => !duties.includes(entry))
  // A timed code that stays (Arzt, a Termin's entry …) inside the template's working time: never cut, the person is
  // left alone and told why (the plan refuses such an overlap too).
  const inTheWay = kept.find(entry => entry.kind === 'code' && !isTargetGapCode(entry.codeKey) && entry.start !== null
    && entry.end !== null && written.some(row => row.kind !== 'break' && row.start !== null && row.end !== null
      && row.start < entry.end! && entry.start! < row.end))
  if (inTheWay) return inTheWay.codeKey === 'doctor' ? 'doctor_overlap' : 'entry_overlap'
  const day: DomainEntry[] = [
    ...kept,
    ...written.map((row): DomainEntry => {
      const code = row.absenceCodeId === null ? undefined : codes.get(row.absenceCodeId)
      return {
        employeeId, date, kind: row.kind, codeKey: (code?.key ?? null) as CodeKey | null,
        creditMode: row.kind === 'code' ? (code?.creditMode ?? 'none') : 'timed',
        start: row.start, end: row.end, breakStart: row.breakStart, breakEnd: row.breakEnd, countsAsStaff: row.countsAsStaff,
      }
    }),
  ]
  if (templateCellConflict(day)) return 'conflict'
  const cell = { employeeId, date }
  const before = describeCellAt(tx, cell, names)
  if (duties.length > 0) tx.delete(entries).where(inArray(entries.id, duties.map(entry => entry.id))).run()
  tx.insert(entries).values(written.map(values => ({
    ...values, date, closureId: null, updatedAt: timestamp, updatedBy: actor.id,
  }))).run()
  logChange(tx, {
    facilityId, ...cell, field: 'entry', before, after: describeCellAt(tx, cell, names), actorId: actor.id, now: timestamp,
  })
  dropStaleSickLeave(tx, cell)
  return duties.length > 0 ? 'replaced' : 'filled'
}

/**
 * „Tagesvorlage einsetzen“ (day overview of the plan): writes the Tagesvorlage into the facility's plan on `date`, for
 * the people in it who are still the facility's staff (a group template: still the group's members; 'gone' otherwise),
 * cell by cell as applyTemplateCell does in the chosen mode ('fill' „Nur leere Felder füllen“ or 'replace' „Dienste
 * ersetzen“), naming whom it skipped and why and counting whose duties already were the template's ('unchanged').
 * Info 1 / Info 2 (only a template of the whole facility) go into empty fields only (fillDayNote). Week templates give
 * day_template_not_found.
 */
export function applyDayTemplate(
  db: Db, actor: SessionUser, facilityId: number, id: number, date: IsoDate, mode: DayTemplateApplyMode, now: Date = new Date(),
): DayTemplateApplyResult {
  if (!isValidIsoDate(date)) throw new ServiceError(400, 'invalid_date')
  const template = requireTemplate(db, facilityId, id, 'day')
  // A protected code (Mutterschutz, Beschäftigungsverbot) in a template row is never written into the plan.
  const protectedIds = protectedCodeIds(db)
  const rows = db.select().from(weekTemplateEntries).where(eq(weekTemplateEntries.weekTemplateId, id))
    .orderBy(asc(weekTemplateEntries.start), asc(weekTemplateEntries.id)).all()
    .filter(row => row.weekday === 0 && (row.absenceCodeId === null || !protectedIds.has(row.absenceCodeId)))
  const { staff, order, nameOf } = templatePeople(db, facilityId, template.groupId, rows)
  const people = [...Map.groupBy(rows, row => row.employeeId)]
    .sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || a - b)
  const context = cellContext(db, actor, facilityId, template.groupId, mode, now)
  const result: DayTemplateApplyResult = { filled: 0, unchanged: 0, skipped: [], infosKept: false }

  db.transaction((tx) => {
    const plan = loadPlanCells(tx, facilityId, date, date, mode)
    for (const [employeeId, group] of people) {
      const outcome = applyTemplateCell(tx, context, plan, staff.get(employeeId), employeeId, date, group)
      if (outcome === 'filled' || outcome === 'replaced') result.filled += 1
      else if (outcome === 'unchanged') result.unchanged += 1
      else if (outcome !== 'nothing') result.skipped.push({ employeeId, name: nameOf.get(employeeId) ?? '', reason: outcome })
    }
    // Info 1 / Info 2 are the facility's day notes: only a template of the whole facility has them.
    for (const info of template.groupId === null ? infosOf(tx, id).filter(row => row.weekday === 0) : []) {
      result.infosKept = fillDayNote(tx, actor, facilityId, date, info, now).kept
    }
  })
  return result
}

/** What applyTemplateCell needs for the facility's plan, loaded once. */
function cellContext(
  db: Db, actor: SessionUser, facilityId: number, templateGroupId: number | null, mode: DayTemplateApplyMode, now: Date,
): CellContext {
  return {
    actor, facilityId, templateGroupId, mode, closures: loadClosures(db, facilityId),
    codes: new Map(loadCodes(db).map(code => [code.id, code])), keepTimesOf: savedTimesKeeper(db, facilityId),
    names: groupNames(db, facilityId), timestamp: now.toISOString(),
  }
}

/**
 * The people a template's rows plan: the facility's staff a template may still write (`staff`; a group template only
 * the group's current members), the facility's order of its staff (`order`), and everyone's name (`nameOf`, also of
 * those who left or moved, for the result).
 */
function templatePeople(db: Db, facilityId: number, groupId: number | null, rows: { employeeId: number }[]) {
  const employeesOfFacility = loadEmployees(db, facilityId)
  const order = new Map(employeesOfFacility.map((employee, index) => [employee.id, index]))
  const staff = new Map(employeesOfFacility
    .filter(employee => groupId === null || employee.groupId === groupId)
    .map(employee => [employee.id, employee]))
  const ids = [...new Set(rows.map(row => row.employeeId))]
  const nameOf = new Map(ids.length === 0 ? [] : db.select({ id: employees.id, name: employees.name }).from(employees)
    .where(inArray(employees.id, ids)).all().map(row => [row.id, row.name]))
  return { staff, order, nameOf }
}

/**
 * A fingerprint of the facility's plan of the week (its own staff's and its helpers' entries there, with what they
 * hold): any entry entered, changed or deleted gives another one. Robust where the change log is not: that one only
 * records released months, and entries' own timestamps tell nothing about deleted entries. It also changes without
 * anybody editing the week: someone moves in or out, a service is deleted, adoptShiftTimes, a reset to the release
 * (new ids); an edit changed back counts as unchanged (docs/BETRIEB.md, „Dienstplanvorlagen“).
 */
function weekFingerprint(db: Db, facilityId: number, weekStart: IsoDate): string {
  const week = loadEntries(db, { from: weekStart, to: addDays(weekStart, WEEKDAYS - 1), planFacilityId: facilityId })
    .map(entry => [
      entry.id, entry.employeeId, entry.date, entry.kind, entry.templateId, entry.codeId, entry.start, entry.end, entry.breakStart,
      entry.breakEnd, entry.countsAsStaff, entry.groupId, entry.homeOffice, entry.note, entry.helpFacilityId,
    ])
    .sort((a, b) => (a[0] as number) - (b[0] as number))
  return createHash('sha256').update(JSON.stringify(week)).digest('hex')
}

/** Records that the template filled the week (in the apply's transaction, after its entries are written). */
function recordUse(db: Db, actor: SessionUser, template: typeof weekTemplates.$inferSelect, weekStart: IsoDate, appliedAt: string): void {
  db.insert(weekTemplateUses).values({
    facilityId: template.facilityId, weekStart, templateId: template.id, templateName: template.name, appliedAt,
    appliedBy: actor.username, weekFingerprint: weekFingerprint(db, template.facilityId, weekStart),
  }).run()
}

/**
 * The templates applied to the facility's plan weeks (by Monday) from `from` to `to`, the latest first, and whether the
 * week's plan changed since the latest one (its fingerprint then differs from now). Weeks without any are left out.
 */
export function weekTemplateUsesOf(
  db: Db, facilityId: number, from: IsoDate, to: IsoDate,
): Map<IsoDate, { uses: WeekTemplateUseDto[]; changedSince: boolean }> {
  const rows = db.select().from(weekTemplateUses)
    .where(and(eq(weekTemplateUses.facilityId, facilityId), gte(weekTemplateUses.weekStart, from), lte(weekTemplateUses.weekStart, to)))
    .orderBy(desc(weekTemplateUses.appliedAt), desc(weekTemplateUses.id))
    .all()
  const result = new Map<IsoDate, { uses: WeekTemplateUseDto[]; changedSince: boolean }>()
  for (const [weekStart, uses] of Map.groupBy(rows, row => row.weekStart)) {
    result.set(weekStart, {
      uses: uses.map(({ templateName, appliedAt, appliedBy }) => ({ templateName, appliedAt, appliedBy })),
      changedSince: uses[0]!.weekFingerprint !== weekFingerprint(db, facilityId, weekStart),
    })
  }
  return result
}

/**
 * Whether filling a week writes the template's day into the plan, before closures and occupied cells: Monday–Friday on
 * the employee's working days; Saturday/Sunday on every day employed without a public holiday, a whole Büro/VZ day only
 * on a working day (see applyWeekTemplate). Never on a day of an entered long absence (Langzeitkrank, Kur/Reha,
 * Sonstiges): the person is not there.
 */
function fillsDay(
  info: EmploymentInfo, date: IsoDate, day: number,
  cell: Pick<typeof weekTemplateEntries.$inferSelect, 'kind' | 'absenceCodeId' | 'start' | 'end'>[],
): boolean {
  if (longAbsenceOn(info.longAbsences, date)) return false
  if (!isTemplateWeekend(day) || cell.some(row => row.kind === 'code' && row.start === null && row.end === null)) {
    return isWorkday(info, date)
  }
  return isEmployedOn(info, date) && !isHolidayIn(date, info.holidays)
}

/**
 * Remembers which template a plan week was saved as or filled from (the latest one wins), for the whole facility
 * (group 0) or for the template's group.
 */
function markWeek(db: Db, template: typeof weekTemplates.$inferSelect, weekStart: IsoDate): void {
  const weekTemplateId = template.id
  db.insert(weekTemplateMarks).values({ facilityId: template.facilityId, groupId: template.groupId ?? 0, weekStart, weekTemplateId })
    .onConflictDoUpdate({
      target: [weekTemplateMarks.facilityId, weekTemplateMarks.groupId, weekTemplateMarks.weekStart], set: { weekTemplateId },
    }).run()
}

/**
 * Template names per plan week (by its Monday) of the facility between from and to, for the plan's week rows: keyed
 * '0' for the whole facility's template and by group id for a group's template. Weeks without any are left out.
 */
export function weekTemplateNames(
  db: Db, facilityId: number, from: IsoDate, to: IsoDate,
): Map<IsoDate, Record<string, string>> {
  const rows = db.select({ weekStart: weekTemplateMarks.weekStart, groupId: weekTemplateMarks.groupId, name: weekTemplates.name })
    .from(weekTemplateMarks)
    .innerJoin(weekTemplates, eq(weekTemplateMarks.weekTemplateId, weekTemplates.id))
    .where(and(
      eq(weekTemplateMarks.facilityId, facilityId),
      gte(weekTemplateMarks.weekStart, from), lte(weekTemplateMarks.weekStart, to),
    ))
    .orderBy(asc(weekTemplateMarks.weekStart), asc(weekTemplateMarks.groupId))
    .all()
  const names = new Map<IsoDate, Record<string, string>>()
  for (const row of rows) {
    const week = names.get(row.weekStart) ?? {}
    week[String(row.groupId)] = row.name
    names.set(row.weekStart, week)
  }
  return names
}

/**
 * After a service (Dienst) got new times: its fixed shifts in all templates that still have the old times get the new
 * ones, unless that would clash with other entries of the same template day. Returns how many were updated.
 */
export function adoptShiftTimesInTemplates(
  db: Db, facilityId: number, shiftTemplateId: number, oldTimes: TimeSpan, newTimes: TimeSpan,
): number {
  const rows = db.select({ entry: weekTemplateEntries, code: absenceCodes })
    .from(weekTemplateEntries)
    .innerJoin(weekTemplates, eq(weekTemplateEntries.weekTemplateId, weekTemplates.id))
    .leftJoin(absenceCodes, eq(weekTemplateEntries.absenceCodeId, absenceCodes.id))
    .where(eq(weekTemplates.facilityId, facilityId))
    .all()
  const asDomain = ({ entry, code }: (typeof rows)[number]): DomainEntry => ({
    employeeId: entry.employeeId, date: '', kind: entry.kind, codeKey: (code?.key ?? null) as CodeKey | null,
    creditMode: entry.kind === 'code' ? (code?.creditMode ?? 'none') : 'timed',
    start: entry.start, end: entry.end, breakStart: entry.breakStart, breakEnd: entry.breakEnd, countsAsStaff: entry.countsAsStaff,
  })
  let updated = 0
  for (const row of rows) {
    const { entry } = row
    const outdated = entry.kind === 'shift' && entry.shiftTemplateId === shiftTemplateId && entry.start === oldTimes.start
      && entry.end === oldTimes.end && entry.breakStart === oldTimes.breakStart && entry.breakEnd === oldTimes.breakEnd
    if (!outdated) continue
    const day = rows.filter(other => other.entry.weekTemplateId === entry.weekTemplateId
      && other.entry.employeeId === entry.employeeId && other.entry.weekday === entry.weekday)
    const changed = { ...asDomain(row), ...newTimes }
    if (dayConflict(day.map(other => (other === row ? changed : asDomain(other))), changed)) continue
    db.update(weekTemplateEntries).set(newTimes).where(eq(weekTemplateEntries.id, entry.id)).run()
    updated += 1
  }
  return updated
}
