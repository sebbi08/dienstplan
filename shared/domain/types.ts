export type Minutes = number
export type IsoDate = string

/** 'break' = an additional break that is subtracted from the working time of its day. */
export type EntryKind = 'shift' | 'special' | 'code' | 'break'
export type CreditMode = 'daily_target' | 'timed' | 'none'
export type CodeKey =
  | 'vacation' | 'special_leave' | 'sick' | 'child_sick' | 'maternity' | 'employment_ban' | 'training' | 'school' | 'other'
  | 'prep_time' | 'office' | 'doctor' | 'holiday' | 'closure_day' | 'overtime_off'

/** Minimal entry shape used by all domain calculations. */
export interface DomainEntry {
  employeeId: number
  date: IsoDate
  kind: EntryKind
  codeKey: CodeKey | null
  /** 'timed' for shifts and special shifts; the code's mode for codes. */
  creditMode: CreditMode
  start: Minutes | null
  end: Minutes | null
  breakStart: Minutes | null
  breakEnd: Minutes | null
  countsAsStaff: boolean
  /** The group this single duty counts for (null or missing = the employee's home group). */
  groupId?: number | null
  /** „Homeoffice – zählt ohne Stempeln“: the time counts as if stamped (missing = false). */
  homeOffice?: boolean
  /**
   * „Volle Dauer anrechnen“ on a Fortbildung with times: the hours account credits its whole time, not the daily target
   * (missing = false; balance.ts, isFullCreditTraining).
   */
  fullCredit?: boolean
}
