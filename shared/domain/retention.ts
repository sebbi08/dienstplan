import { addDays, parseIsoDate, todayIso, toIsoDate } from './dates'
import type { Role } from '../types/api'
import type { IsoDate } from './types'
import { addMonths } from './visits'

export type EmployeeDeleteMode = 'off' | 'provider' | 'managers'

export const EMPLOYEE_DELETE_MODES: readonly EmployeeDeleteMode[] = ['off', 'provider', 'managers']

export interface RetentionSettings {
  timeYears: number
  assessmentYears: number
  /**
   * „Ausgezahlte Überstunden, Verträge, Gehalt“: default 8 years, the period of Buchungsbelege since 1 January 2025
   * (§ 147 Abs. 3 AO, § 257 Abs. 4 HGB as amended by the Bürokratieentlastungsgesetz IV; 10 before, migration 0105).
   */
  paidOvertimeYears: number
  /** Information only: pension-relevant records are kept this long elsewhere. */
  pensionYears: number
  cashYears: number
  /** BEM records (§ 167 Abs. 2 SGB IX): whole years after the process ended (completed, declined, no answer). */
  bemYears: number
  /** Mutterschutz records (MuSchG): whole years after the case ended (§ 27 Abs. 5 MuSchG: kept 2 years). */
  maternityYears: number
  employeeDelete: EmployeeDeleteMode
  /**
   * „Lohnunterlagen bewahrt ein Lohnbüro/Steuerbüro auf“: yes (default) = „Lohn und Steuer“ of someone who left may be
   * deleted the day after leaving, like the other personal data; no = the facility keeps them itself, PAYROLL_YEARS
   * after the end of the leaving year (§ 41 EStG Lohnkonto, § 147 AO).
   */
  payrollOffice: boolean
  /** „Infogespräche“ not taken over as a Vormerkung: whole months after the visit day (1–60, default 12). */
  infoVisitMonths: number
  /** Declined applicants (Bewerbung, Hospitation, Praktikum): whole months after the refusal (1–24, default 6). */
  applicantMonths: number
  /**
   * Open applicants without any activity („ohne Abschluss“): listed under Löschfristen this many whole months after the
   * last change or day (1–60, default 12).
   */
  openApplicantMonths: number
  /**
   * Vormerkungen (waitlist children never admitted): whole months after the desired start („geplanter Eintritt“), without
   * one after the day they were put on the waitlist, else created (1–60, default 12; waitlistDeletableFrom).
   */
  waitlistMonths: number
  /**
   * The next four count whole years after the end of the calendar month of a row's date (oldRowsBefore): data of children
   * and employees still there, which no leaving day ever makes due. Anwesenheiten (with pick-up persons, meals, the month
   * remarks and the change log): default 3.
   */
  attendanceYears: number
  /** Zeiterfassung of employees still there (stamps, corrections, notes, offline stamps, plan change log): default 8. */
  staffTimeYears: number
  /** Teamsitzungen with their minutes and participants, by the meeting day: default 3. */
  teamMeetingYears: number
  /** Gruppenbuch (week themes, day texts and its change log), by the week's Monday or the day: default 3. */
  groupBookYears: number
  /** Hygieneplan: the ticks (who did which task when), by the day they were done: default 2 (since 2026-12-17). */
  hygieneYears: number
}

/** Without a Lohnbüro: „Lohn und Steuer“ are kept 6 years after the end of the leaving year (§ 41 EStG, § 147 AO). */
export const PAYROLL_YEARS = 6

export const RETENTION_DEFAULTS: RetentionSettings = {
  timeYears: 2,
  assessmentYears: 3,
  paidOvertimeYears: 8,
  pensionYears: 30,
  cashYears: 10,
  bemYears: 3,
  maternityYears: 2,
  employeeDelete: 'provider',
  payrollOffice: true,
  infoVisitMonths: 12,
  applicantMonths: 6,
  openApplicantMonths: 12,
  waitlistMonths: 12,
  attendanceYears: 3,
  staffTimeYears: 8,
  teamMeetingYears: 3,
  groupBookYears: 3,
  hygieneYears: 2,
}

export const RETENTION_YEARS_RANGE = { min: 1, max: 40 } as const
export const INFO_VISIT_MONTHS_RANGE = { min: 1, max: 60 } as const
/**
 * Declined applicants: at least 1 month, at most 24. The default 6 covers the two months for a claim under § 15 Abs. 4
 * AGG, the three months for the lawsuit (§ 61b ArbGG) and the time the post takes.
 */
export const APPLICANT_MONTHS_RANGE = { min: 1, max: 24 } as const
/** Open applicants without activity: 1 to 60 months, like the info visits. */
export const OPEN_APPLICANT_MONTHS_RANGE = { min: 1, max: 60 } as const
/** Vormerkungen: 1 to 60 months, like the info visits. */
export const WAITLIST_MONTHS_RANGE = { min: 1, max: 60 } as const
/**
 * „Ausgezahlte Überstunden, Verträge, Gehalt“ are kept at least this long: Buchungsbelege 8 years (§ 147 Abs. 3 AO,
 * § 257 Abs. 4 HGB); it also covers the 5 years of the accident reports in it (DGUV Vorschrift 1 § 24 Abs. 6).
 */
export const PAID_OVERTIME_MIN_YEARS = 8
/**
 * The Zeiterfassung of employees still there is kept at least this long: the records of working time beyond 8 hours a
 * day (§ 16 Abs. 2 ArbZG) and of the minimum wage (§ 17 Abs. 1 MiLoG) for 2 years.
 */
export const STAFF_TIME_MIN_YEARS = 2
export const RETENTION_CASH_YEARS_RANGE = { min: 1, max: 30 } as const

/** Domain error with a machine-readable code; services map it to a 400. */
export class RetentionSettingsError extends Error {
  constructor(public readonly code: string = 'retention_settings_invalid') {
    super(code)
    this.name = 'RetentionSettingsError'
  }
}

/** 1 January of the year after `years` full years following the year of `date`. */
function firstJanuaryAfter(date: IsoDate, years: number): IsoDate {
  return toIsoDate(parseIsoDate(date).year + years + 1, 1, 1)
}

/**
 * The first day each category of someone who left on `leftOn` may be deleted. `payroll` („Lohn und Steuer“): with a
 * Lohnbüro the day after leaving (with the personal data), without one 1 January after the leaving year + 6 years.
 */
export function retentionDueDates(leftOn: IsoDate, settings: RetentionSettings): {
  immediate: IsoDate; time: IsoDate; assessment: IsoDate; paidOvertime: IsoDate; payroll: IsoDate
} {
  const immediate = addDays(leftOn, 1)
  return {
    immediate,
    time: firstJanuaryAfter(leftOn, settings.timeYears),
    assessment: firstJanuaryAfter(leftOn, settings.assessmentYears),
    // Never below 8 years, also for a lower value stored before (PAID_OVERTIME_MIN_YEARS).
    paidOvertime: firstJanuaryAfter(leftOn, Math.max(settings.paidOvertimeYears, PAID_OVERTIME_MIN_YEARS)),
    payroll: settings.payrollOffice ? immediate : firstJanuaryAfter(leftOn, PAYROLL_YEARS),
  }
}

/**
 * Whether the role may delete a left employee by hand („Endgültig löschen“) under the Träger setting: aus nobody, nur
 * Träger the Träger, Leitung und Träger both. The other guards (own record, Träger account, not left yet) come on top.
 */
export function mayDeleteEmployeeByHand(mode: EmployeeDeleteMode, role: Role | null | undefined): boolean {
  if (mode === 'off') return false
  if (mode === 'provider') return role === 'provider'
  return role === 'provider' || role === 'admin'
}

/**
 * Rows dated before the returned day are due under a period of `years` whole years after the end of their calendar
 * month: the first day of today's month, `years` earlier. A row of November 2023 with 3 years is due from 1 December 2026.
 */
export function oldRowsBefore(today: IsoDate, years: number): IsoDate {
  const { year, month } = parseIsoDate(today)
  return toIsoDate(year - years, month, 1)
}

/** The first day the rows of `month` (YYYY-MM) are due: the day after the month ended, `years` later. */
export function oldMonthDueFrom(month: string, years: number): IsoDate {
  return addMonths(`${month}-01`, 1 + 12 * years)
}

/**
 * A Vormerkung (never admitted) may be deleted `months` after its desired start („geplanter Eintritt“), without one after
 * the day it was put on the waitlist, without that after the day it was created (`createdAt`, an ISO time: its day in
 * Berlin, as every other day of the app).
 */
export function waitlistDeletableFrom(
  child: { plannedEntryDate: IsoDate | null; waitlistedOn: IsoDate | null; createdAt: string }, months: number,
): IsoDate {
  return addMonths(waitlistStart(child), months)
}

/** The day a Vormerkung's months count from (waitlistDeletableFrom). */
export function waitlistStart(child: { plannedEntryDate: IsoDate | null; waitlistedOn: IsoDate | null; createdAt: string }): IsoDate {
  return child.plannedEntryDate ?? child.waitlistedOn ?? todayIso(new Date(child.createdAt))
}

/** First day a cash box may be deleted, from the date its period starts at; null = nothing to keep, deletable any time. */
export function cashDeletableFrom(lastEntryDate: IsoDate | null, cashYears: number): IsoDate | null {
  return lastEntryDate === null ? null : firstJanuaryAfter(lastEntryDate, cashYears)
}

function years(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RetentionSettingsError()
  }
  return value
}

/**
 * Whole years 1–40 (cash 1–30), whole months for the info visits and the Vormerkungen (1–60) and the declined
 * applicants (1–24) and a delete mode, otherwise retention_settings_invalid (no period is „nie“). „Ausgezahlte Überstunden,
 * Verträge, Gehalt“ at least PAID_OVERTIME_MIN_YEARS (retention_paid_overtime_too_short); a lower value stored before
 * (`storedPaidOvertimeYears`, kept unchanged) is still accepted – it counts as 8 anyway (retentionDueDates). The
 * Zeiterfassung of employees still there at least STAFF_TIME_MIN_YEARS (retention_staff_time_too_short).
 */
export function checkRetentionSettings(input: unknown, storedPaidOvertimeYears?: number): RetentionSettings {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new RetentionSettingsError()
  const raw = input as Record<string, unknown>
  const { min, max } = RETENTION_YEARS_RANGE
  const mode = raw.employeeDelete
  if (!EMPLOYEE_DELETE_MODES.includes(mode as EmployeeDeleteMode)) throw new RetentionSettingsError()
  if (typeof raw.payrollOffice !== 'boolean') throw new RetentionSettingsError()
  const paidOvertimeYears = years(raw.paidOvertimeYears, min, max)
  if (paidOvertimeYears < PAID_OVERTIME_MIN_YEARS && paidOvertimeYears !== storedPaidOvertimeYears) {
    throw new RetentionSettingsError('retention_paid_overtime_too_short')
  }
  const staffTimeYears = years(raw.staffTimeYears, min, max)
  if (staffTimeYears < STAFF_TIME_MIN_YEARS) throw new RetentionSettingsError('retention_staff_time_too_short')
  return {
    timeYears: years(raw.timeYears, min, max),
    assessmentYears: years(raw.assessmentYears, min, max),
    paidOvertimeYears,
    pensionYears: years(raw.pensionYears, min, max),
    cashYears: years(raw.cashYears, RETENTION_CASH_YEARS_RANGE.min, RETENTION_CASH_YEARS_RANGE.max),
    bemYears: years(raw.bemYears, min, max),
    maternityYears: years(raw.maternityYears, min, max),
    employeeDelete: mode as EmployeeDeleteMode,
    payrollOffice: raw.payrollOffice,
    infoVisitMonths: years(raw.infoVisitMonths, INFO_VISIT_MONTHS_RANGE.min, INFO_VISIT_MONTHS_RANGE.max),
    applicantMonths: years(raw.applicantMonths, APPLICANT_MONTHS_RANGE.min, APPLICANT_MONTHS_RANGE.max),
    openApplicantMonths: years(raw.openApplicantMonths, OPEN_APPLICANT_MONTHS_RANGE.min, OPEN_APPLICANT_MONTHS_RANGE.max),
    waitlistMonths: years(raw.waitlistMonths, WAITLIST_MONTHS_RANGE.min, WAITLIST_MONTHS_RANGE.max),
    attendanceYears: years(raw.attendanceYears, min, max),
    staffTimeYears,
    teamMeetingYears: years(raw.teamMeetingYears, min, max),
    groupBookYears: years(raw.groupBookYears, min, max),
    hygieneYears: years(raw.hygieneYears, min, max),
  }
}
