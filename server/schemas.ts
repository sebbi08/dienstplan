import { z } from 'zod'
import { BEM_ANSWERS, BEM_LIMITS, BEM_MEASURE_STATUSES, BEM_STEP_KINDS } from '../shared/domain/bem'
import { ACCESS_GROUPS } from '../shared/domain/accessLog'
import { DATA_EXPORT_KINDS } from '../shared/domain/dataExport'
import { AUDIENCE_KEYS, audienceFromVisibility } from '../shared/domain/audience'
import { EVENT_VISIBILITIES } from '../shared/domain/calendarEvents'
import {
  CONSENT_AREA_MAX, CONSENT_SHORT_MAX, CONSENT_TEXT_MAX, OVERVIEW_FIELD_KEYS, SHEET_COLUMNS_MAX, SHEET_NAME_MAX,
} from '../shared/domain/childConsents'
import { CALL_RANK_MAX } from '../shared/domain/callOrder'
import { CARE_FEE_BATCH_MAX } from '../shared/domain/careFeeBulk'
import { CHILD_IMPORT_LIMITS } from '../shared/domain/childImport'
import { CHILD_GENDERS, PARENTS_STATUSES, SIBLINGS_MAX } from '../shared/domain/children'
import { CHILD_MOVE_BLOCKS } from '../shared/domain/childMoves'
import { parseChildPrintSections } from '../shared/domain/childPrint'
import { CHILD_SORTS } from '../shared/domain/childSort'
import { MAX_APPLY_CELLS } from '../shared/domain/clearDuties'
import { CLOSURE_ONLY_CONTRACTS } from '../shared/domain/closureOnlyLeave'
import { CONTACT_LIMITS } from '../shared/domain/contacts'
import { isValidIsoDate } from '../shared/domain/dates'
import { DOCUMENT_SCOPES } from '../shared/domain/documentTargets'
import { FORM_KINDS, FORM_LIMITS } from '../shared/domain/forms'
import { HYGIENE_AREA_NAME_MAX, HYGIENE_FREQUENCIES, HYGIENE_TASK_TEXT_MAX } from '../shared/domain/hygiene'
import { KNOWLEDGE_KINDS, KNOWLEDGE_LIMITS } from '../shared/domain/knowledge'
import { LEAVE_REQUEST_KINDS } from '../shared/domain/leave'
import { LEAVE_FORFEIT_TEXT_MAX } from '../shared/domain/leaveForfeit'
import { ONBOARDING_LIMITS, ONBOARDING_ROLES, ONBOARDING_STATUSES } from '../shared/domain/onboarding'
import { STORED_LONG_ABSENCE_REASONS } from '../shared/domain/longAbsence'
import { EMPLOYMENT_BAN_KINDS, MATERNITY_NOTE_MAX } from '../shared/domain/maternity'
import { PARENTAL_LEAVE_NOTE_MAX } from '../shared/domain/parentalLeave'
import { OFFLINE_BATCH_MAX } from '../shared/domain/offlineStamps'
import { EMPLOYEE_DOCUMENT_FOLDERS } from '../shared/domain/personnel'
import { MAX_REQUIREMENT_INTERVAL_MONTHS } from '../shared/domain/requirements'
import { DISTRICT_FLAGS, DISTRICT_SIDES, SCHOOL_DISTRICT_LIMITS } from '../shared/domain/schoolDistricts'
import { DECLINE_REASON_MAX, SIGN_REQUEST_NOTE_MAX, SIGN_REQUEST_TITLE_MAX, parseRecipientIds } from '../shared/domain/signRequests'
import { QUALIFICATIONS } from '../shared/domain/staffing/types'
import {
  GENDERS, STAFF_LIST_AUDIENCES, STAFF_LIST_COLUMN_KEYS, STAFF_LIST_LIMITS, STAFF_LIST_SORTS,
} from '../shared/domain/staffLists'
import { REQUIRED_DOCUMENT_MODES } from '../shared/domain/requiredDocuments'
import { BREAK_MODES, STAMP_CHANNELS } from '../shared/domain/stamping'
import { TEMPLATE_ENTRY_TYPES } from '../shared/domain/templateEntries'
import { JOB_KEYS } from '../shared/domain/tvoed'
import { COVERAGE_MODES } from '../shared/domain/warnings'
import { TEMPLATE_INFO_MAX } from '../shared/domain/weekTemplates'
import { COLOR_KEYS, EVE_LEAVE_OPTIONS, REVIEW_SECTIONS, type MeetingKind } from '../shared/types/api'

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidIsoDate)
export const minutes = z.number().int().min(0).max(1440)

export const loginSchema = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(200),
})

/** The code of the second sign-in step: six digits from the app or a Wiederherstellungs-Code (server/services/twoFactor.ts). */
export const twoFactorCodeSchema = z.object({ code: z.string().min(1).max(40) })

export const passwordChangeSchema = z.object({
  currentPassword: z.string().max(200),
  newPassword: z.string().max(200),
})

const nullableMinutes = minutes.nullable().optional()
const label = z.string().max(100)

export const idParams = z.object({ id: z.coerce.number().int().positive() })
/** The format (exactly six digits) is checked by setPin, so the form shows „Die PIN muss aus 6 Ziffern bestehen.“. */
export const pinSchema = z.object({ pin: z.string().max(20) })
/** „Meine Tablet-PIN“ → „PIN speichern“: the own password and the new PIN twice; changeOwnPin checks the rest (server/services/ownPin.ts). */
export const ownPinSchema = z.object({
  currentPassword: z.string().max(200),
  pin: z.string().max(20),
  pinRepeat: z.string().max(20),
})
/** „PIN zurücksetzen“: the own password only; resetOwnPin checks it (server/services/ownPin.ts). */
export const ownPinResetSchema = z.object({ currentPassword: z.string().max(200) })
/**
 * „Datensicherung“ → Sicherungs-Passwort (server/services/backupEncryption.ts): the own login password, the new
 * Sicherungs-Passwort twice and „sicher aufgeschrieben“; the service checks length, match and the box.
 */
const newBackupPassword = {
  currentPassword: z.string().max(200),
  password: z.string().max(200),
  passwordRepeat: z.string().max(200),
  writtenDown: z.boolean(),
}
export const backupPasswordSetSchema = z.object(newBackupPassword)
/** „Passwort ändern“: the old Sicherungs-Passwort as well. */
export const backupPasswordChangeSchema = z.object({ ...newBackupPassword, oldPassword: z.string().max(200) })
/** „Neues Sicherungs-Passwort festlegen (altes vergessen)“: the confirmation that the old backups become unusable. */
export const backupPasswordForgottenSchema = z.object({ ...newBackupPassword, confirmLoss: z.boolean() })
/** „Passwort prüfen“. */
export const backupPasswordCheckSchema = z.object({ password: z.string().max(200) })
export const terminalStampSchema = z.object({ employeeId: z.number().int(), pin: z.string().max(10), action: z.enum(['in', 'out']) })
/**
 * The tablet's offline queue (docs/BETRIEB.md „Stempeln ohne Netz am Tablet“): its clock now, and per stamp the random
 * client id, the person, the PIN, Kommt/Geht and the tablet's clock at the tap (ISO with offset); at most 50 per request.
 */
export const offlineStampsSchema = z.object({
  clientNow: z.iso.datetime({ offset: true }),
  stamps: z.array(z.object({
    clientId: z.string().regex(/^[\w-]{8,64}$/),
    employeeId: z.number().int(),
    pin: z.string().max(10),
    action: z.enum(['in', 'out']),
    stampedAt: z.iso.datetime({ offset: true }),
  })).max(OFFLINE_BATCH_MAX),
})
/** Unlocking the child records at the tablet: the person and the PIN (checked by the service). */
export const tabletUnlockSchema = z.object({ employeeId: z.number().int(), pin: z.string().max(10) })
export const dateParams = z.object({ date: isoDate })
export const monthParams = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
})
export const yearQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) })
/** The leave planning of „Kalender & Urlaub“: the year; `summary=1` without the year calendar. */
export const leavePlanningQuery = yearQuery.extend({ summary: z.literal('1').optional() })
  .transform(query => ({ year: query.year, summary: query.summary === '1' }))
/** „Alle Anträge und Urlaube“: the year and the filters (empty or missing = all). */
export const leaveYearListQuery = yearQuery.extend({
  employeeId: z.preprocess(value => (value === '' ? undefined : value), z.coerce.number().int().positive().optional()),
  kind: z.preprocess(value => (value === '' ? undefined : value), z.enum(['vacation', 'special_leave', 'overtime_off', 'training', 'school']).optional()),
  status: z.preprocess(value => (value === '' ? undefined : value), z.enum(['open', 'approved', 'rejected', 'withdrawn', 'direct']).optional()),
})
export const employeeYearParams = idParams.extend({ year: z.coerce.number().int().min(2000).max(2100) })

/** „2. Pause“ of the entry dialog (checked by the service: inside the entry, not overlapping its break or another break). */
const secondBreakSchema = z.object({ start: minutes, end: minutes }).nullable().optional()
export const entryInputSchema = z.object({
  kind: z.enum(['shift', 'special', 'code', 'break']),
  templateId: z.number().int().nullable().optional(),
  codeId: z.number().int().nullable().optional(),
  start: nullableMinutes,
  end: nullableMinutes,
  breakStart: nullableMinutes,
  breakEnd: nullableMinutes,
  note: z.string().max(200).nullable().optional(),
  groupId: z.number().int().positive().nullable().optional(),
  homeOffice: z.boolean().optional(),
  employeeChildId: z.number().int().positive().nullable().optional(),
  // Sonderurlaub: key and text are checked by the service (special_leave_reason_invalid, special_leave_text_*).
  specialLeaveReason: z.string().max(40).nullable().optional(),
  specialLeaveText: z.string().max(1000).nullable().optional(),
  /** „Volle Dauer anrechnen“: only on a Fortbildung with times (checked by the service: full_credit_not_allowed). */
  fullCredit: z.boolean().optional(),
  secondBreak: secondBreakSchema,
})
export const applyEntriesSchema = z.object({
  // Up to 2000 cells: „Nur Dienste löschen“ for a whole month sends every cell with a duty.
  cells: z.array(z.object({ employeeId: z.number().int(), date: isoDate })).min(1).max(MAX_APPLY_CELLS),
  mode: z.enum(['replace', 'add', 'clear', 'clear_duties']),
  /** 'clear_duties' for the month of one group view: only the duties counting for this group. */
  groupId: z.number().int().positive().nullable().optional(),
  entry: entryInputSchema.nullable(),
})
export const dayNoteSchema = z.object({ field: z.enum(['info1', 'info2']), value: z.string().max(200) })
/** „Rückgängig“ / „Wiederholen“ in the Dienstplan: the steps of one entry of the page's history (server/services/planUndo.ts). */
export const planUndoSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(10) })
export const revertSchema = z.object({ keys: z.array(z.string().max(40)).min(1).max(2000) })
export const entryTimesSchema = z.object({
  start: minutes, end: minutes, breakStart: minutes.nullable(), breakEnd: minutes.nullable(), homeOffice: z.boolean().optional(),
  fullCredit: z.boolean().optional(), secondBreak: secondBreakSchema,
})
export const entryGroupSchema = z.object({ groupId: z.number().int().positive().nullable() })

const weeklyMinutes = z.number().int().min(0).max(80 * 60)
const workdays = z.number().int().min(1).max(127)
/** A group of the facility, or null for none (Springer). */
export const groupIdSchema = z.number().int().positive().nullable()
export const employeeCreateSchema = z.object({
  name: label, shortName: z.string().max(10), weeklyMinutes, validFrom: isoDate, workdays: workdays.optional(),
  vacationDays: z.number().min(0).max(100).nullable().optional(), carriedOverDays: z.number().min(0).max(100).nullable().optional(),
  /** The entry year's own entitlement (needs vacationDays, checked by the service: entry_year_days_without_yearly). */
  entryYearVacationDays: z.number().min(0).max(100).nullable().optional(),
  openingBalanceMinutes: z.number().int().min(-200_000).max(200_000).nullable().optional(),
  stampVia: z.enum(STAMP_CHANNELS).optional(), breakMode: z.enum(BREAK_MODES).optional(),
  groupId: groupIdSchema.optional(),
  /** MM-DD, checked by the service (employee_birthday_invalid); left out = none. */
  birthday: z.string().max(10).nullable().optional(),
  /** „Urlaub nur an Schließtagen“ from the year of validFrom on (left out = no). */
  closureOnlyLeave: z.boolean().optional(),
  /** Its „Vertraglicher Urlaubsanspruch“ (left out = „nach TVöD“), with the own value for 'own' (checked by the service). */
  closureOnlyContract: z.enum(CLOSURE_ONLY_CONTRACTS).optional(),
  closureOnlyContractDays: z.number().nullable().optional(),
  /** „Einarbeitungs-Checkliste“: the Vorlage to start for the new person (null or left out = none). */
  onboardingTemplateId: z.number().int().positive().nullable().optional(),
  onboardingMentorId: z.number().int().positive().nullable().optional(),
  onboardingClosingTalkOn: isoDate.nullable().optional(),
})
/** The closure leave preview of the create form: the fields of employeeCreateSchema it reads (weekly hours optional). */
export const closurePreviewSchema = employeeCreateSchema
  .pick({
    validFrom: true, workdays: true, vacationDays: true, entryYearVacationDays: true, carriedOverDays: true, closureOnlyLeave: true,
    closureOnlyContract: true, closureOnlyContractDays: true,
  })
  .extend({ weeklyMinutes: weeklyMinutes.optional() })
/** groupId and birthday left out keep them; the birthday (MM-DD) is checked by the service (employee_birthday_invalid). */
export const employeeUpdateSchema = z.object({
  name: label, shortName: z.string().max(10), leftOn: isoDate.nullable(), groupId: groupIdSchema.optional(),
  birthday: z.string().max(10).nullable().optional(),
  // Staffing ratio; left out = unchanged, checked by the service (qualification_invalid, staffing_share_invalid).
  qualification: z.string().max(20).nullable().optional(),
  staffingShare: z.number().nullable().optional(),
  // Personnel file blocks: left out = unchanged; the service checks the keys (403) and the formats (400 with the code).
  personal: z.object({
    birthYear: z.number().nullable(), street: z.string().max(200).nullable(), postalCode: z.string().max(20).nullable(),
    city: z.string().max(100).nullable(), phone: z.string().max(50).nullable(), email: z.string().max(200).nullable(),
    // Vorname, Nachname, Geschlecht (null = keine Angabe): left out = unchanged.
    firstName: z.string().max(100).nullable().optional(), lastName: z.string().max(100).nullable().optional(),
    gender: z.enum(GENDERS).nullable().optional(),
  }).optional(),
  sensitive: z.object({
    nationality: z.string().max(100).nullable(), disability: z.boolean(), disabilityDegree: z.number().nullable(),
    disabilityEqual: z.boolean(), disabilityUntil: z.string().max(10).nullable(),
  }).optional(),
})
/**
 * Mitarbeitende → „Listen“: a list's definition. The name (required), the columns (at least one) and the choices for
 * „nur Gruppen …“ / „einzelne Personen“ are checked by the service (German messages), as are the columns the person may
 * not add (403).
 */
const staffListIds = z.array(z.number().int().min(0)).max(STAFF_LIST_LIMITS.ids)
export const staffListSchema = z.object({
  name: z.string().max(STAFF_LIST_LIMITS.name),
  columns: z.array(z.enum(STAFF_LIST_COLUMN_KEYS)).max(STAFF_LIST_LIMITS.columns),
  audience: z.enum(STAFF_LIST_AUDIENCES),
  groupIds: staffListIds,
  employeeIds: staffListIds,
  withLeft: z.boolean(),
  sort: z.enum(STAFF_LIST_SORTS),
})
export const moveSchema = z.object({ direction: z.enum(['up', 'down']) })
/** Deleting a left employee: `confirm` in the body is the name typed by hand (anything else, or nothing, is 400 employee_delete_confirm_mismatch). */
export const employeeDeleteSchema = z.object({ confirm: z.string().max(200).catch('') }).catch({ confirm: '' })
export const hoursSchema = z.object({ weeklyMinutes, validFrom: isoDate, workdays: workdays.optional() })
/** „Stundenkonto ab“; the date itself is checked by setBalanceFrom, so the form shows its German message. */
export const balanceFromSchema = z.object({ balanceFrom: z.string().max(10).nullable() })
export const adjustmentSchema = z.object({
  date: isoDate, minutes: z.number().int().min(-200_000).max(200_000), reason: z.string().max(200),
  /** „ausgezahlt“ (default no): kept for the longer retention period after the employee left. */
  paidOut: z.boolean().optional(),
})
export const adjustmentParams = z.object({
  id: z.coerce.number().int().positive(), adjustmentId: z.coerce.number().int().positive(),
})
/** Only the „ausgezahlt“ mark of a booked adjustment changes. */
export const adjustmentPaidOutSchema = z.object({ paidOut: z.boolean() })
export const entitlementSchema = z.object({ days: z.number().min(0).max(100), carriedOverDays: z.number().min(0).max(100) })
/**
 * „Urlaub nur an Schließtagen“ on or off from a year on (left out: the current year), or its „Vertraglicher
 * Urlaubsanspruch“ (contract, with the own value for 'own'; checked by the service).
 */
export const closureOnlyLeaveSchema = z.union([
  z.object({ enabled: z.boolean(), fromYear: z.number().int().min(2000).max(2100).optional() }).strict(),
  z.object({ contract: z.enum(CLOSURE_ONLY_CONTRACTS), contractDays: z.number().nullable().optional() }).strict(),
])
/**
 * „Zusatztag nur für dieses Jahr“: days and reason are checked by the service (leave_extra_days_invalid, reason_required,
 * leave_extra_reason_too_long), so the dialog shows its German message.
 */
export const leaveExtraDaysSchema = z.object({
  year: z.number().int().min(2000).max(2100), days: z.number(), reason: z.string().max(1000),
})
export const leaveExtraDaysParams = idParams.extend({ extraId: z.coerce.number().int().positive() })

/** „Ist ein Pflichttermin“ of a closure in „Schließtag“ mode (closureRequirement.ts checks the rest like a Termin). */
const closureRequirementSchema = z.object({
  title: z.string().max(200), requirementTypeId: z.number().int().positive(), start: minutes, end: minutes,
  breakStart: minutes.nullable(), breakEnd: minutes.nullable(), visibility: z.enum(['all', 'groups', 'employees']),
  groupIds: z.array(z.number().int().positive()).max(100), employeeIds: z.array(z.number().int().positive()).max(500),
  trainingFullCredit: z.boolean(),
  restoreTraining: z.array(z.object({ employeeId: z.number().int().positive(), date: isoDate })).max(2000).optional(),
})
/** `requirement`: an object makes or changes the closure's Pflichttermin, null removes it, left out keeps it. */
export const closureSchema = z.object({
  startDate: isoDate, endDate: isoDate, label, mode: z.enum(['vacation', 'closure_day']),
  requirement: closureRequirementSchema.nullable().optional(),
})

export const templateSchema = z.object({
  shortLabel: z.string().max(10), label, start: minutes, end: minutes,
  breakStart: minutes.nullable(), breakEnd: minutes.nullable(), countsAsStaff: z.boolean(),
  pairsWithPrepTime: z.boolean(), homeOffice: z.boolean().optional(), sortOrder: z.number().int().optional(),
})
export const codeUpdateSchema = z.object({ label, color: z.enum(COLOR_KEYS), creditMode: z.enum(['daily_target', 'timed', 'none']) })
/** groupId: the group the rule applies to (null = the whole facility); left out = the whole facility, on update unchanged. */
export const coverageRuleSchema = z.object({
  label, start: minutes, end: minutes.nullable(), minCount: z.number().int().min(1).max(20), active: z.boolean(),
  groupId: z.number().int().positive().nullable().optional(),
  /** Weekday mask Mo = 1 … Fr = 16; left out on update keeps the rule's weekdays, on create means all. */
  weekdays: z.number().int().min(1).max(31).optional(),
  /** „Genau dieser Dienst“ / „Zeitraum besetzt“; left out on update keeps the rule's mode, on create means exact. */
  mode: z.enum(COVERAGE_MODES).optional(),
})

/**
 * One weekday's opening hours with its optional „Betreuung nur bis“ (careUntil) and the period of those care times;
 * the service checks the times, the number of days, the minimum counts and the order of the period.
 */
const dayHoursSchema = z.object({
  open: z.number().nullable(), close: z.number().nullable(), closed: z.boolean(), careUntil: z.number().nullable().optional(),
})
const openingHoursSchema = z.object({
  days: z.array(dayHoursSchema).max(20), minAtOpening: z.number(), minAtClosing: z.number(),
  careFrom: isoDate.nullable().optional(), careTo: isoDate.nullable().optional(),
})
/** `hours: null` removes the hours (a group falls back to the facility's). */
export const openingHoursBodySchema = z.object({ hours: openingHoursSchema.nullable() })

export const userCreateSchema = z.object({
  username: z.string().max(50), password: z.string().max(200),
  role: z.enum(['provider', 'admin', 'group_lead', 'observer', 'terminal']), employeeId: z.number().int().nullable(),
})
export const userUpdateSchema = z.object({
  role: z.enum(['provider', 'admin', 'group_lead', 'observer', 'terminal']), employeeId: z.number().int().nullable(), active: z.boolean(),
  // Gone: „darf Kinderakten pflegen“ is an exception of the rights API now; a stale client sending it gets 400 use_rights_api.
  canEditChildren: z.unknown().optional(),
})
export const passwordResetSchema = z.object({ password: z.string().max(200) })
export const appSettingsSchema = z.object({ timeTrackingFrom: isoDate.nullable() })

export const timeRecordCreateSchema = z.object({ employeeId: z.number().int(), date: isoDate, start: minutes, end: minutes })
export const timeRecordUpdateSchema = z.object({ start: minutes, end: minutes })
export const earlyClosureSchema = z.object({ date: isoDate, closedFrom: minutes, reason: z.string().max(200) })
/** An appointment: endDate null = one day; groupIds / employeeIds only count for „Bestimmte Gruppen“ / „Bestimmte Personen“. */
export const calendarEventSchema = z.object({
  date: isoDate, endDate: isoDate.nullable(), start: minutes.nullable(), end: minutes.nullable(), title: z.string().max(200),
  visibility: z.enum(EVENT_VISIBILITIES), groupIds: z.array(z.number().int().positive()).max(100),
  employeeIds: z.array(z.number().int().positive()).max(500),
  /** „Für alle sichtbar“ (kept only with „Bestimmte Personen“; left out = unchanged on a change, off when new). */
  visibleToAll: z.boolean().optional(),
  /** „Auch am Tablet“ (counts where the tablet would see it; left out = unchanged on a change, on when new). */
  onTablet: z.boolean().optional(),
  /** „Pflichttermin“ of this kind (null = none; left out = unchanged on a change, none when new). */
  requirementTypeId: z.number().int().positive().nullable().optional(),
  /** „Ist eine Fortbildung – im Dienstplan eintragen“ / „Ganze Dauer als Arbeitszeit anrechnen“ (left out = unchanged / off when new). */
  planTraining: z.boolean().optional(),
  trainingFullCredit: z.boolean().optional(),
  /** The break of its Fortbildung entries, von–bis (both or neither; the service checks it, left out = unchanged / none). */
  trainingBreakStart: minutes.nullable().optional(),
  trainingBreakEnd: minutes.nullable().optional(),
  /** Days removed by hand to give back („wieder eintragen“). */
  restoreTraining: z.array(z.object({ employeeId: z.number().int().positive(), date: isoDate })).max(2000).optional(),
  /** Writing its Fortbildung into an already released month was confirmed (409 event_training_released otherwise). */
  confirmReleased: z.boolean().optional(),
})
/** „Teilnahme bestätigen“: the people ticked as having taken part. */
export const eventAttendanceSchema = z.object({ employeeIds: z.array(z.number().int().positive()).max(1000) })
/** The print view of the plan and the year calendar: `?print=1`, `&internal=1` „Interne Termine mitdrucken“. */
export const printViewQuery = z.object({ print: z.literal('1').optional(), internal: z.literal('1').optional() })
  .transform(query => ({ print: query.print === '1', internal: query.internal === '1' }))
/**
 * The plan's view: as printViewQuery, plus `&hours=1` „Stunden mitdrucken“ – only in the print view (the service honours
 * it only for a plan editor).
 */
export const planViewQuery = z.object({
  print: z.literal('1').optional(), internal: z.literal('1').optional(), hours: z.literal('1').optional(),
}).transform(query => ({ print: query.print === '1', internal: query.internal === '1', hours: query.print === '1' && query.hours === '1' }))
/** The appointment dialog's choices; `eventId`: the appointment being changed (its people who left, see „former“). */
export const calendarEventAudienceQuery = z.object({ eventId: z.coerce.number().int().positive().optional() })
/** leftAt is checked by the service (invalid_time), so a wrong time gets its own message. */
export const earlySickLeaveSchema = z.object({
  employeeId: z.number().int().positive(), date: isoDate, leftAt: z.number().nullable(), note: z.string().max(200).nullable().optional(),
})
export const timeDayNoteSchema = z.object({ employeeId: z.number().int(), date: isoDate, note: z.string().max(200) })
/** A day of a person stamped on Urlaub (server/services/vacationStamps.ts): body or query. */
export const vacationStampSchema = z.object({ employeeId: z.coerce.number().int().positive(), date: isoDate })
export const stampSchema = z.object({ action: z.enum(['in', 'out']) })
export const timeMonthQuery = monthParams.extend({ employeeId: z.coerce.number().int().positive() })
/** groupId: the group the template is for (null or left out = the whole facility). */
export const weekTemplateSaveSchema = z.object({ name: label, weekStart: isoDate, groupId: groupIdSchema.optional() })
export const weekTemplateRenameSchema = z.object({ name: label })
/** „Vorlage einsetzen“: mode as for a Tagesvorlage; left out = 'fill' („Nur leere Felder füllen“). */
export const weekTemplateApplySchema = z.object({ weekStart: isoDate, mode: z.enum(['fill', 'replace']).default('fill') })
/** The templates listed: the week templates (left out) or the Tagesvorlagen ('day'). */
export const weekTemplateListQuery = z.object({ kind: z.enum(['week', 'day']).default('week') })
/** „Als Tagesvorlage speichern“: one plan day; groupId as for a week. */
export const dayTemplateSaveSchema = z.object({ name: label, date: isoDate, groupId: groupIdSchema.optional() })
/** „Tagesvorlage einsetzen“: 'fill' = „Nur leere Felder füllen“, 'replace' = „Dienste ersetzen“. */
export const dayTemplateApplySchema = z.object({ date: isoDate, mode: z.enum(['fill', 'replace']) })
/**
 * A whole template from its editor; the weekday (0 = Monday … 6 = Sunday, a Tagesvorlage only 0) is checked by the
 * service (invalid_weekday). kind only counts when creating (left out = a week).
 */
export const weekTemplateInputSchema = z.object({
  name: label,
  kind: z.enum(['week', 'day']).optional(),
  groupId: groupIdSchema,
  entries: z.array(entryInputSchema.omit({ groupId: true, fullCredit: true, secondBreak: true }).extend({
    employeeId: z.number().int(), weekday: z.number().int(), countsAsStaff: z.boolean().optional(),
  })).max(2000),
  /**
   * Info 1 / Info 2 per weekday. The service checks the trimmed text against TEMPLATE_INFO_MAX (as long as the plan's
   * info fields) and answers info_too_long; here only a bound for the request size.
   */
  infos: z.array(z.object({
    weekday: z.number().int(), info1: z.string().max(TEMPLATE_INFO_MAX * 5), info2: z.string().max(TEMPLATE_INFO_MAX * 5),
  })).max(20).optional(),
})
/** Saving a changed service: applyFrom = also give existing shifts from that day on the new times (null = only new entries). */
export const templateChangeSchema = templateSchema.extend({ applyFrom: isoDate.nullable().optional() })
export const contractSchema = z.object({
  personnelNumber: z.string().max(30).nullable(),
  employedSince: isoDate.nullable(), jobKey: z.enum(JOB_KEYS).nullable(), jobOther: z.string().max(100).nullable(),
  /** One of PAY_GROUPS, or an old one (S 10) that is the one stored; checked by the service (invalid_pay_group). */
  payGroup: z.string().max(10).nullable(), payLevel: z.number().int().min(1).max(6).nullable(),
  /** „befristet bis“; left out = unchanged. */
  fixedTermUntil: isoDate.nullable().optional(),
  /** „Probezeit bis“; left out = unchanged, checked by the service (probation_until_invalid). */
  probationUntil: z.string().max(10).nullable().optional(),
  /** „Ausbildung/Studium hier bis“; left out = unchanged, checked by the service (training_until_invalid). */
  trainingUntil: z.string().max(10).nullable().optional(),
  /** „Anerkennungsjahr zählt als Stufe 1“; left out = unchanged. */
  recognitionYearCounts: z.boolean().optional(),
  /** „Stufe 1 beginnt am“; left out = unchanged, checked by the service (level_one_since_invalid). */
  levelOneSince: z.string().max(10).nullable().optional(),
})
/** Lohn und Steuer; the formats are the service's (400 iban_invalid, tax_id_invalid, sv_number_invalid, tax_class_invalid). */
export const payrollSchema = z.object({
  taxId: z.string().max(30).nullable(), taxClass: z.number().nullable(), svNumber: z.string().max(30).nullable(),
  healthInsurer: z.string().max(100).nullable(), iban: z.string().max(50).nullable(), accountHolder: z.string().max(100).nullable(),
  denomination: z.string().max(50).nullable(),
})
/** The section „Kinder“ saved at once; the birth dates are checked by the service (child_birth_date_invalid). */
export const employeeChildrenSchema = z.object({
  singleParent: z.boolean(),
  children: z.array(z.object({
    id: z.number().int().positive().nullable().optional(),
    firstName: z.string().max(100).nullable(),
    birthDate: z.string().max(10),
    disabledDependent: z.boolean(),
  })).max(50),
})
/**
 * Kinderkrankentage: the four values (the ranges are the service's, 400 child_sick_settings_invalid), or
 * `{ legal: true }` to go back to the legal values of each year.
 */
const settingsDays = z.union([z.number(), z.string().max(10)])
export const childSickSettingsSchema = z.union([
  z.strictObject({ legal: z.literal(true) }),
  z.object({
    // An emptied field comes as '' and is refused by the service with its own message (not as a generic 400).
    perChild: settingsDays, maxPerYear: settingsDays, singleParentPerChild: settingsDays, singleParentMax: settingsDays,
  }),
])

/** A Mutterschutz case (MuSchG); the order of the days and the note's length again in the service. */
export const maternityCaseSchema = z.object({
  notifiedOn: isoDate, expectedBirth: isoDate, actualBirth: isoDate.nullable(), extendedAfter: z.boolean(),
  breastfeedingUntil: isoDate.nullable(), authorityNotifiedOn: isoDate.nullable(), riskAssessmentOn: isoDate.nullable(),
  employmentBan: z.enum(EMPLOYMENT_BAN_KINDS), banFrom: isoDate.nullable(), banTo: isoDate.nullable(),
  banNote: z.string().max(MATERNITY_NOTE_MAX + 100), endedOn: isoDate.nullable(),
  miscarriageOn: isoDate.nullable().optional(), miscarriageWeek: z.number().int().nullable().optional(), miscarriageWaived: z.boolean().optional(),
})
/** „Schutzfristen eintragen“ / „Beschäftigungsverbot eintragen“; `overwrite` replaces planned duties and leave. */
export const maternityBookingSchema = z.object({
  kind: z.enum(['protection', 'ban']), overwrite: z.boolean(), afterBirthOnly: z.boolean().optional(), removeClosureLeave: z.boolean().optional(),
})
/** Deleting a case: also remove the days it booked in the plan. */
export const maternityDeleteQuery = z.object({ removeEntries: z.enum(['0', '1']).optional() })

/** „Längere Abwesenheit“: Langzeitkrank, Kur/Reha or Sonstiges; `end` null = „bis auf Weiteres“ (the order again in the service). */
export const longAbsenceSchema = z.object({
  reason: z.enum(STORED_LONG_ABSENCE_REASONS), start: isoDate, end: isoDate.nullable(),
})

/** „entfernen“ at „Schließtag als Urlaub gebucht“: the long absence as the section lists it (its source and first day). */
export const longAbsenceClosureLeaveSchema = z.object({ source: z.enum(['entry', 'maternity', 'parentalLeave']), start: isoDate })

/** „Elternzeit eintragen“: the end comes computed from a duration in months when the dialog took one; the service checks. */
export const parentalLeaveSchema = z.object({
  childId: z.number().int().positive().nullable(), childBirthDate: isoDate, start: isoDate, end: isoDate,
  partTimeWeeklyMinutes: z.number().int().nullable(), partTimeWorkdays: z.number().int().nullable().optional(), reduceLeave: z.boolean(), note: z.string().max(PARENTAL_LEAVE_NOTE_MAX + 100),
  protectionAfterBirthUntil: isoDate.nullable().optional(),
})
/** The dialog's check: the period being changed, if any. */
export const parentalLeaveCheckSchema = parentalLeaveSchema.extend({ exceptId: z.number().int().positive().nullable() })
export const parentalLeaveSettingsSchema = z.object({ visibleToAll: z.boolean() })

/** The rights page: bundle ids and scopes stay strings here; the rights service answers 400 with a code for bad ones. */
export const rightsRoleParams = z.object({ role: z.string().max(40) })
export const roleRightsSchema = z.object({
  bundles: z.array(z.object({ id: z.string().max(60), enabled: z.boolean(), scope: z.string().max(20).nullable().optional() })).max(100),
})
export const userRightsSchema = z.object({
  overrides: z.array(z.object({
    bundle: z.string().max(60), effect: z.string().max(20), scope: z.string().max(20).nullable().optional(),
  })).max(100),
})
export const stampingSchema = z.object({
  stampVia: z.enum(STAMP_CHANNELS), breakMode: z.enum(BREAK_MODES),
  // „Flexible Arbeitszeit“ (left out: unchanged).
  flexibleHours: z.boolean().optional(),
})
/** „Nur Kinderzahlen (keine Namen, keine Akten)“ of an employee (tab „Zugang“). */
export const countsOnlySchema = z.object({ countsOnly: z.boolean() }).strict()
export const notificationsReadSchema = z.object({ ids: z.array(z.number().int().positive()).max(500) })
export const leaveModuleSchema = z.object({ enabled: z.boolean(), plannerIds: z.array(z.number().int().positive()).max(50) })
export const leaveMaxSchema = z.object({ value: z.number().int().min(1).max(100).nullable() })
/** „Wir arbeiten nach TVöD SuE“ and the choice for 24 and 31 December. */
export const leaveCountingSchema = z.object({ tvoedSue: z.boolean(), eveLeave: z.enum(EVE_LEAVE_OPTIONS) })
// The notice on remaining leave: the date is checked by the service (invalid_forfeit_date), so the answer is in German.
export const leaveForfeitSettingsSchema = z.object({
  day: z.number().int().min(1).max(31), month: z.number().int().min(1).max(12), text: z.string().max(LEAVE_FORFEIT_TEXT_MAX),
})
export const leaveForfeitReadSchema = z.object({ year: z.number().int().min(2000).max(2100) })
/** „Mein Urlaub“: Urlaub, Überstundenfrei, Fortbildung, Schule (shared/domain/leave.ts). */
const leaveRequestKind = z.enum(LEAVE_REQUEST_KINDS).default('vacation')
export const leaveRangeQuery = z.object({ from: isoDate, to: isoDate, kind: leaveRequestKind })
export const leaveRequestSchema = z.object({ from: isoDate, to: isoDate, note: z.string().max(300), kind: leaveRequestKind })
export const leaveDecisionSchema = z.object({ approve: z.boolean(), note: z.string().max(300), overwrite: z.boolean() })
/** „Abwesenheit eintragen“: the leave kinds, Fortbildung and Schule (shared/types/api.ts AbsenceEntryKind). */
const absenceEntryKind = z.enum(['vacation', 'special_leave', 'overtime_off', 'training', 'school'])
/** „Abwesenheit eintragen“ for an employee; `overwrite` replaces duties on the days (asked first). */
export const leaveEntrySchema = z.object({
  from: isoDate, to: isoDate, kind: absenceEntryKind, overwrite: z.boolean().default(false),
  // Sonderurlaub: the reason, checked by the service like in the plan.
  specialLeaveReason: z.string().max(40).nullable().optional(),
  specialLeaveText: z.string().max(1000).nullable().optional(),
})
/** „Bearbeiten“ of a listed period: the period as listed (`old`) is replaced by the new one in one go. */
export const leaveEntryReplaceSchema = leaveEntrySchema.extend({
  old: z.object({ from: isoDate, to: isoDate, kind: absenceEntryKind }),
})
/**
 * „Entfernen“ of a listed period; `timed` (Fortbildung, Schule): the period listed with a time, so only such entries go
 * (without it only the ones without a time).
 */
export const leaveEntryRemovalQuery = z.object({
  from: isoDate, to: isoDate, kind: absenceEntryKind,
  timed: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
})
// Long only for the common print page of many letters (its ids); PDF_PATH names every other query.
export const pdfQuery = z.object({ path: z.string().max(3000), name: z.string().regex(/^[\w.-]{1,80}$/) })
/** „Kinderakte drucken“: `?sections=master,contacts,…` (shared/domain/childPrint.ts); left out = every section. */
export const childPrintQuery = z.object({ sections: z.string().max(200).optional() }).transform((query, context) => {
  const sections = parseChildPrintSections(query.sections)
  if (sections === null) {
    context.addIssue({ code: 'custom', message: 'invalid_sections', path: ['sections'] })
    return z.NEVER
  }
  return { sections }
})
/** The state code is checked only by the service, so every unknown value answers 400 state_invalid. */
export const facilityCreateSchema = z.object({ name: z.string().max(80), state: z.string().optional() })
export const facilityUpdateSchema = facilityCreateSchema.extend({ assumptionDay: z.boolean().optional() })
export const activeFacilitySchema = z.object({ facilityId: z.number().int().positive() })
export const employeeFacilitySchema = z.object({ facilityId: z.number().int().positive() })
const moveIds = z.array(z.number().int().positive()).max(5000)
/**
 * „Kind in andere Einrichtung verschieben“: the target and what is ticked (shared/domain/childMoves.ts); left out =
 * everything, as the dialog ticks it by default. Ids of other records are ignored by the service. `groupId`: the group in
 * the new facility (left out or null = none).
 */
export const childFacilitySchema = z.object({
  facilityId: z.number().int().positive(),
  selection: z.object({
    documentIds: moveIds, formIds: moveIds, meetingIds: moveIds, blocks: z.array(z.enum(CHILD_MOVE_BLOCKS)).max(CHILD_MOVE_BLOCKS.length),
    pdfIds: moveIds.optional(),
  }).optional(),
  groupId: z.number().int().positive().nullable().optional(),
})
/** „Verschieben am …“: the same for a later day (the service checks the day). */
export const plannedMoveSchema = childFacilitySchema.extend({ date: isoDate, groupId: z.number().int().positive().nullable().default(null) })
export const plannedMoveDeleteQuery = z.object({ ended: z.enum(['true']).optional() })
export const childMovePreviewQuery = z.object({ facilityId: z.coerce.number().int().positive() })
export const childLeaveSchema = z.object({ leftOn: isoDate })
/** The range (whole years 1-10) is checked by the service, which answers invalid_retention. */
export const childRetentionSchema = z.object({ years: z.number() })
/** Sperrvermerk (Art. 18 DSGVO) of a child record or a personnel file: on with a reason, or off (server/services/restrictions.ts). */
export const restrictionSchema = z.object({ restricted: z.boolean(), reason: z.string().max(2000) })
/** The link to the Träger's privacy notice; the service checks the address (https only) and the length of both. */
export const privacyNoticeSchema = z.object({ url: z.string().max(2000), label: z.string().max(500) })
/**
 * One item of the Träger's retention overview by its key (the service checks the format, 400 retention_key_invalid);
 * for the old rows of a facility the day the shown count ran to (`before`): a new month due since is refused (409
 * retention_item_changed).
 */
export const retentionItemSchema = z.object({ key: z.string().max(100), before: isoDate.optional() })
/** „Alle fälligen löschen“: the keys shown on the page, at most 1000; `befores` as `before` above, by key. */
export const retentionDueSchema = z.object({
  keys: z.array(z.string().max(100)).max(1000),
  befores: z.record(z.string().max(100), isoDate).optional().refine(value => value === undefined || Object.keys(value).length <= 1000),
})
/** „Datenauskunft“: the person whose data the ZIP holds (a child record, an employee, an account without employee). */
export const dataExportQuery = z.object({ kind: z.enum(DATA_EXPORT_KINDS), id: z.coerce.number().int().positive() })
/**
 * The Träger's staffing overrides, path → number; the service checks the paths and the values (staffing_override_invalid)
 * and whether the rules stay usable (staffing_rules_invalid).
 */
export const staffingOverridesSchema = z.object({ overrides: z.record(z.string().max(200), z.unknown()) })
/** „Auf Vorgabe zurücksetzen“: without `path` every override goes, with it only that one. */
export const staffingResetQuery = z.object({ path: z.string().max(200).optional() })
/**
 * The live estimate while a group is created or edited: the group type ('' or left out = none; an unknown key gives the
 * reason unknown_group_type), the places (left out = none) and the group being edited (left out = a new group).
 */
export const staffingEstimatePreviewQuery = z.object({
  groupType: z.string().max(40).optional().transform(value => (value ? value : null)),
  capacity: z.coerce.number().int().min(1).max(200).optional().transform(value => value ?? null),
  groupId: z.coerce.number().int().positive().optional().transform(value => value ?? null),
})
/** A key of the state's group types (null = none); the service answers staffing_group_type_invalid for any other. */
export const groupTypeSchema = z.object({ groupType: z.string().max(40).nullable() })
export const helpOutSchema = z.object({
  employeeId: z.number().int().positive(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
})
export const groupNameSchema = z.object({ name: z.string().max(80) })
/** The range (whole number 1-200 or null) is checked by the service, which answers invalid_capacity. */
export const groupCapacitySchema = z.object({ capacity: z.number().nullable() })
/**
 * A group's age limits as a whole list; the ranges, duplicates and the number of rules (at most 20) are checked by the
 * service, which answers the German codes (so no length limit here, which would answer a non-German error).
 */
export const groupAgeLimitsSchema = z.object({
  rules: z.array(z.object({ fromYears: z.number(), toYears: z.number(), maxChildren: z.number() })),
})
/** The range (whole number 1-999 or null) is checked by the service, which answers invalid_facility_capacity. */
export const facilityCapacitySchema = z.object({ capacity: z.number().nullable() })
/**
 * Whose contact data (Einstellungen → Einrichtung, one card per facility): the facility named, else the one the request
 * works in. The service decides who may (the Träger every facility, the Leitung only the own one).
 */
export const facilityContactQuery = z.object({ facilityId: z.coerce.number().int().positive().optional() })
/** The Träger allows (paired) or ends help-outs between two facilities (server/services/helpoutPairs.ts). */
export const helpoutPairSchema = z.object({
  facilityId: z.number().int().positive(), otherFacilityId: z.number().int().positive(), paired: z.boolean(),
})
/** The two facilities whose future help-outs are shown before their pair is ended. */
export const helpoutPairQuery = z.object({
  facilityId: z.coerce.number().int().positive(), otherFacilityId: z.coerce.number().int().positive(),
})
/** The facility's contact data; the formats and lengths are checked by the service, which answers the German codes. */
export const facilityContactSchema = z.object({
  street: z.string(), postalCode: z.string(), city: z.string(), website: z.string(), operator: z.string(), manager: z.string(),
  contacts: z.array(z.object({ kind: z.string(), value: z.string(), belongsTo: z.string(), label: z.string().optional() })),
})
/** A palette key of GROUP_COLORS (null = no colour); the service answers invalid_group_color for any other. */
export const groupColorSchema = z.object({ color: z.string().max(20).nullable() })
/** Whether the group is for school children (after-school care). */
export const groupSchoolChildrenSchema = z.object({ forSchoolChildren: z.boolean() })
/** The groups the staff of a group may also read; the service checks that they belong to its facility. */
export const groupReadAccessSchema = z.object({ readable: z.array(z.number().int().positive()).max(100) })
/** The values are checked by the service, which answers invalid_school_cutoff. */
export const schoolSettingsSchema = z.object({ cutoffMonth: z.number(), cutoffDay: z.number(), ageYears: z.number() })
/**
 * A documentation setting with the optional start („Beginn“) of interval mode; the numbers and the start are checked by
 * the service, which answers reminder_setting_invalid (reminder_date_invalid for the start).
 */
export const docSettingsSchema = z.object({
  mode: z.enum(['off', 'interval', 'birthday']), intervalMonths: z.number(), leadWeeks: z.number(), docSince: z.string().optional(),
})
/** The facility's reminder settings; the numbers are checked by the service, which answers reminder_setting_invalid. */
export const reminderSettingsSchema = z.object({
  noGroupDoc: docSettingsSchema, birthdayLeadDays: z.number(), staffBirthdayLeadDays: z.number(), leavingLeadWeeks: z.number(),
})
/**
 * The tablet settings of a facility. The lock time and the windows without the automatic lock are checked by the service
 * (tablet_lock_minutes_invalid, tablet_windows_too_many …); windows left out stay as they are.
 */
export const tabletSettingsSchema = z.object({
  lockMinutes: z.number(), showWaitlist: z.boolean(), showFutureContracts: z.boolean(),
  noLockWindows: z.array(z.object({ start: z.number(), end: z.number() })).max(50).optional(),
})
/**
 * Late / early marks of the time tracking. The tolerance is checked by the service, which answers mark_tolerance_invalid;
 * an emptied number field arrives as '' or null and passes here, so the user gets that German error.
 */
export const timeMarkSettingsSchema = z.object({ toleranceMinutes: z.union([z.number(), z.literal(''), z.null()]), markEarlyLeave: z.boolean() })
/**
 * The switch "deregister school children automatically". Switching on needs the children the preview showed, each
 * with its leaving day (`confirmed`; the preview's entries can be sent back as they are, further fields are dropped);
 * the service refuses when they are not the ones it would deregister now.
 */
export const autoLeaveSchema = z.object({
  value: z.boolean(),
  confirmed: z.array(z.object({ id: z.number().int().positive(), leftOn: isoDate })).max(5000).optional(),
})
/** The Kita year's start year; the range is checked by the service, which answers invalid_year. */
export const occupancyQuery = z.object({ year: z.coerce.number() })
/**
 * intervalMonths: due again every … months (null = needed once); firstIntervalMonths: the second one after … months
 * (null = after the interval, left out = unchanged).
 */
export const requirementTypeSchema = z.object({
  name: z.string().max(80), intervalMonths: z.number().int().min(1).max(MAX_REQUIREMENT_INTERVAL_MONTHS).nullable(),
  firstIntervalMonths: z.number().int().min(1).max(MAX_REQUIREMENT_INTERVAL_MONTHS).nullable().optional(),
})
export const requirementRecordSchema = z.object({
  typeId: z.number().int().positive(), date: isoDate, note: z.string().max(200).nullable().optional(),
})
export const trainingSchema = z.object({ date: isoDate, title: z.string().max(200), note: z.string().max(500).nullable().optional() })
export const emergencyContactSchema = z.object({
  name: z.string().max(100),
  relation: z.string().max(100),
  phone: z.string().max(50),
  phone2: z.string().max(50),
  note: z.string().max(500),
})
export const emergencyConsentSchema = z.object({ consent: z.boolean(), date: isoDate.optional() })
export const myEmergencyConsentSchema = z.object({ consent: z.boolean() })

export const careTypeSchema = z.object({
  name: z.string().max(80),
  start: z.number().int(),
  end: z.number().int(),
  // Ignored (care types are listed by start, end and name); old clients may still send it.
  sortOrder: z.number().int().min(0).max(10000).optional(),
  // 1–7, checked by the service (care_type_invalid_days); left out = 5 for a new care type, unchanged on update.
  daysPerWeek: z.number().optional(),
})
export const documentTypeSchema = z.object({
  name: z.string().max(80),
  important: z.boolean(),
  required: z.boolean(),
  confidentialDefault: z.boolean(),
  // Ignored (document types are listed alphabetically); old clients may still send it.
  sortOrder: z.number().int().min(0).max(10000).optional(),
  // Left out = unchanged: a client that does not know the flag must not take it away.
  careContract: z.boolean().optional(),
})

const triState = z.boolean().nullable()
const optionalDate = isoDate.nullable()
const nullableId = z.number().int().positive().nullable()
const childMasterFields = z.object({
  lastName: z.string().max(100),
  firstName: z.string().max(100),
  birthDate: isoDate,
  // „Geschlecht“ (null = keine Angabe). Left out = the stored one stays (a new child: keine Angabe).
  gender: z.enum(CHILD_GENDERS).nullable().optional(),
  // Geburtsort … „Kommentar zum Betreuungswunsch“: left out by everyone who may not see them (else the service refuses).
  birthPlace: z.string().max(100).optional(),
  nationality: z.string().max(100).optional(),
  secondNationality: z.string().max(100).optional(),
  denomination: z.string().max(100).optional(),
  originCountry: z.string().max(100).optional(),
  livesWith: z.string().max(200).optional(),
  registeredOn: optionalDate.optional(),
  careRequest: z.string().max(2000).optional(),
  // „Familiensprache“ and a second one ('' = keine Angabe), „Stadtteil“. Left out = the stored one stays.
  familyLanguage: z.string().max(100).optional(),
  secondFamilyLanguage: z.string().max(100).optional(),
  address: z.string().max(500),
  cityDistrict: z.string().max(100).optional(),
  groupId: nullableId,
  careTypeId: nullableId,
  entryDate: optionalDate,
  plannedEntryDate: optionalDate,
  // Required: an old client omitting it must not silently turn a waitlist child into a contract child.
  admissionStatus: z.enum(['waitlist', 'contract']),
  waitlistedOn: optionalDate.default(null),
  infoMeetingDate: optionalDate,
  schoolStartDate: optionalDate,
  primarySchool: z.string().max(200),
  schoolDistrict: z.string().max(100),
  keyEducatorId: nullableId,
  note: z.string().max(2000),
  // Left out = the stored one stays (a new child: none).
  futureSchoolContactId: nullableId.optional(),
})
/**
 * Saving the master data of an existing child. `baseGroupId` is the group the form was loaded with and is required:
 * an old client omitting it must not silently undo a group change that was applied while its form was open.
 */
export const childMasterSchema = childMasterFields.extend({
  baseGroupId: nullableId,
  // Left out = the stored one stays: the forms of those who may not change it (only Leitung and Träger) omit it.
  schoolStartDate: optionalDate.optional(),
})
/** A planned group change: the new group, the change day and per section whether it is kept (false = confirm again). */
export const groupChangeSchema = z.object({
  groupId: z.number().int().positive(),
  date: isoDate,
  keep: z.object({
    contacts: z.boolean(), health: z.boolean(), consents: z.boolean(), documents: z.boolean(), careType: z.boolean(),
    keyEducator: z.boolean(),
  }),
  // With keep.documents false: the documents not taken over (left out = the whole section); the service drops other ids.
  reviewDocumentIds: z.array(z.number().int().positive()).max(2000).optional(),
  // "A further care contract has been concluded": the service requires it for a group for school children.
  newContract: z.boolean().optional(),
})
/** Taking a leaving back; the new school start is only needed when the child's school start is already reached. */
export const childUnleaveSchema = z.object({ schoolStartDate: isoDate.optional() })
/** The section of a child's record to confirm again after a group change. */
export const confirmSectionSchema = z.object({ section: z.enum(REVIEW_SECTIONS) })
/** A new child may omit the admission status (a contract child). */
export const childCreateSchema = childMasterFields.extend({
  admissionStatus: z.enum(['waitlist', 'contract']).default('contract'),
})
/** The section „Familie“ (Leitung and Träger in the office). */
export const childFamilySchema = z.object({
  parentsStatus: z.enum(PARENTS_STATUSES).nullable(),
  siblingsTotal: z.number().int().min(0).max(SIBLINGS_MAX).nullable(),
  siblingsHere: z.number().int().min(0).max(SIBLINGS_MAX).nullable(),
  parentFromAbroad: triState,
  familyNote: z.string().max(2000),
})
/** „Bankdaten“; the IBAN's format is the service's (400 iban_invalid). */
export const childBankSchema = z.object({
  paymentMethod: z.string().max(100), accountHolder: z.string().max(200), iban: z.string().max(50), bic: z.string().max(20),
  bankName: z.string().max(200), debtorNumber: z.string().max(100), mandateReference: z.string().max(100), mandateValidFrom: optionalDate,
})
export const childHealthSchema = z.object({
  measlesProof: triState,
  measlesProofDate: optionalDate,
  infectionBriefingDate: optionalDate,
  allergies: z.string().max(2000),
  healthNotes: z.string().max(2000).optional(),
  // Optional: a page loaded before these fields existed leaves them out, and the stored values stay.
  pediatricianName: z.string().max(200).optional(),
  pediatricianPhone: z.string().max(50).optional(),
  healthInsurance: z.string().max(200).optional(),
  medications: z.string().max(2000).optional(),
})
/**
 * The answers to the facility's consent questions as saved from the record (null = keine Angabe); Mama / Papa behind a
 * ja (left out = as stored, see ConsentAnswerInput).
 */
export const childConsentsSchema = z.object({
  answers: z.array(z.object({
    questionId: z.number().int().positive(), value: triState, mother: z.boolean().optional(), father: z.boolean().optional(),
  })).max(500),
})
/** A consent question of the facility (the lengths are checked trimmed in the service). */
export const consentQuestionSchema = z.object({
  text: z.string().max(CONSENT_TEXT_MAX + 50),
  short: z.string().max(CONSENT_SHORT_MAX + 50),
  area: z.string().max(CONSENT_AREA_MAX + 50),
  hidden: z.boolean().optional(),
  parentsChoice: z.boolean().optional(),
})
/** A tab of the children overview: its name and the columns in order. */
export const overviewSheetSchema = z.object({
  name: z.string().max(SHEET_NAME_MAX + 50),
  columns: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('consent'), questionId: z.number().int().positive() }),
    z.object({ type: z.literal('field'), key: z.enum(OVERVIEW_FIELD_KEYS) }),
  ])).max(SHEET_COLUMNS_MAX),
})
/** The new order of a facility's whole list (questions, tabs). */
export const idOrderSchema = z.object({ ids: z.array(z.number().int().positive()).max(500) })
/** „Anrufen als Nr.“ of one phone. */
const callRank = z.number().int().min(1).max(CALL_RANK_MAX).nullable()
export const childContactSchema = z.object({
  name: z.string().max(100),
  relation: z.string().max(100),
  phoneHome: z.string().max(50),
  phoneMobile: z.string().max(50),
  phoneWork: z.string().max(50),
  // Optional: a page loaded before the field existed leaves it out, and the stored address stays.
  email: z.string().max(200).optional(),
  isGuardian: z.boolean(),
  mayPickUp: z.boolean(),
  // Optional: a page loaded before 0194 leaves them out, and the stored ones stay. Its number for the whole person is only
  // read to tell that it would be lost (updateContact, addContact).
  emergencyRank: z.number().nullable().optional(),
  callRankMobile: callRank.optional(),
  callRankHome: callRank.optional(),
  callRankWork: callRank.optional(),
  contactBan: z.boolean(),
  contactBanNote: z.string().max(500),
  note: z.string().max(1000),
  // Left out by everyone who may not see them (else the service refuses).
  salutation: z.string().max(50).optional(),
  title: z.string().max(100).optional(),
  address: z.string().max(500).optional(),
  birthDate: optionalDate.optional(),
  denomination: z.string().max(100).optional(),
  nationality: z.string().max(200).optional(),
  occupation: z.string().max(200).optional(),
})
export const contactOrderSchema = z.object({ ids: z.array(z.number().int().positive()).max(100) })
export const childListQuery = z.object({ status: z.literal('active') })
/** The text fields of the multipart upload (everything arrives as a string). */
export const childDocumentFields = z.object({
  typeId: z.coerce.number().int().positive(),
  title: z.string().max(200),
  documentDate: isoDate,
  confidential: z.enum(['true', 'false']).transform(value => value === 'true'),
})
export const childDocumentSchema = z.object({
  typeId: z.number().int().positive(),
  title: z.string().max(200),
  documentDate: isoDate,
  confidential: z.boolean(),
})
export const fileQuery = z.object({ download: z.enum(['1']).optional() })
/** A PDF observation's file: `print=1` is the print page's request (logged as a print). */
export const formPdfFileQuery = fileQuery.extend({ print: z.enum(['1']).optional() })
/** An attachment of an accident report: only the file (its name is kept as shown), no further fields. */
export const attachmentFields = z.object({})
// Personnel file documents: the form fields of the upload (multipart, all text) and the change of folder and details alike.
/** A Pflichtdokument of the facility as entered; the service checks the name, the folder's key, the template. */
export const requiredDocumentTypeSchema = z.object({
  name: z.string().max(200),
  folder: z.enum(EMPLOYEE_DOCUMENT_FOLDERS),
  appliesTo: z.union([z.literal('all'), z.array(z.enum(QUALIFICATIONS)).max(QUALIFICATIONS.length)]),
  validityMonths: z.number().int().nullable(),
  templateId: z.number().int().positive().nullable(),
  active: z.boolean(),
  mode: z.enum(REQUIRED_DOCUMENT_MODES).default('file'),
  /** „§ 72a SGB VIII (Führungszeugnis)“; left out = unchanged (the service lets only the Träger change it). */
  certificate: z.boolean().optional(),
  /** Taking „§ 72a“ away is confirmed (the service asks first: 409 required_type_certificate_unset). */
  confirmCertificateUnset: z.boolean().optional(),
  /** „nur verlangen, wenn eine Einarbeitungs-Checkliste gestartet ist“; left out = unchanged. */
  onboarding: z.boolean().optional(),
})
/**
 * „Einsicht vermerken“ (a type „nur Einsicht vermerken“): the certificate's date, optionally the day of inspection (the
 * service refuses either after today) and the choice „keine einschlägige Eintragung“ / „Eintragung vorhanden“ – required,
 * no default: left out or null is refused, never read as an entry.
 */
export const requiredInspectionSchema = z.object({
  certificateDate: isoDate, inspectedOn: isoDate.nullable().default(null), noRelevantEntry: z.boolean(),
})
/** „Hochladen“ of a Pflichtdokument (multipart; the folder comes from the type). */
export const requiredDocumentUploadFields = z.object({
  title: z.string().max(200).default(''),
  documentDate: isoDate,
  note: z.string().max(1000).default(''),
})
/** „Vorhandenes Dokument zuordnen“: the type, or null to remove the link. */
export const requiredDocumentLinkSchema = z.object({ typeId: z.number().int().positive().nullable() })
/** ▲/▼ of a Pflichtdokument. */
export const requiredDocumentMoveSchema = z.object({ direction: z.enum(['up', 'down']) })
/** A Vorlage of an Einarbeitungs-Checkliste; name, texts, number of steps and the Pflichtdokument are checked by the service. */
export const onboardingTemplateSchema = z.object({
  name: z.string().max(200),
  steps: z.array(z.object({ section: z.string().max(2500), text: z.string().max(2500), hint: z.string().max(2500) })).max(ONBOARDING_LIMITS.steps * 3),
  intro: z.string().max(10_000).optional(),
  confirmation: z.string().max(10_000).optional(),
  requiredTypeId: z.number().int().positive().nullable(),
  active: z.boolean(),
})
/** „Einarbeitung starten“, and the changes of a started checklist; lengths and required reasons are checked by the service. */
export const onboardingStartSchema = z.object({
  templateId: z.number().int().positive(), mentorId: z.number().int().positive().nullable().optional(), closingTalkOn: isoDate.nullable().optional(),
})
/** The head and the Anmerkungen of a started checklist; what is left out stays. */
export const onboardingUpdateSchema = z.object({
  mentorId: z.number().int().positive().nullable().optional(), closingTalkOn: isoDate.nullable().optional(), remarks: z.string().max(20_000).optional(),
})
export const onboardingStepTextSchema = z.object({ text: z.string().max(10_000), hint: z.string().max(2500) })
export const onboardingReasonSchema = z.object({ reason: z.string().max(2000) })
/** „Entfällt“ with a reason, null takes it back. */
/** The status the list had on the screen; left out: running, so a finished one is not opened again unasked (409 onboarding_finished_meanwhile). */
const seenOnboardingStatus = z.enum(ONBOARDING_STATUSES).default('running')
export const onboardingSkipSchema = z.object({ reason: z.string().max(2000).nullable(), status: seenOnboardingStatus })
export const onboardingStepSchema = z.object({ section: z.string().max(2500), text: z.string().max(2500), hint: z.string().max(2500) })
export const onboardingSignatureRemovalSchema = z.object({ role: z.enum(ONBOARDING_ROLES), reason: z.string().max(2000), status: seenOnboardingStatus })
export const onboardingExplainerSchema = z.object({ explainerId: z.number().int().positive() })
/** Signing a step (multipart, the drawn signature as file): who explained it ('' = the one named already, or signing as that person). */
export const onboardingSignFields = z.object({
  explainerId: z.string().regex(/^\d{0,12}$/).default('').transform(value => Number(value) || null),
  /** The `fingerprint` of the step as it was shown (missing: refused like a changed text). */
  fingerprint: z.string().max(64).default(''),
})
export const onboardingParams = z.object({ id: z.coerce.number().int().positive(), checklistId: z.coerce.number().int().positive() })
export const onboardingStepParams = onboardingParams.extend({ stepId: z.coerce.number().int().positive() })
/** An employee and one of the facility's Pflichtdokumente (upload into its folder). */
export const requiredDocumentParams = z.object({ id: z.coerce.number().int().positive(), typeId: z.coerce.number().int().positive() })
export const employeeDocumentSchema = z.object({
  folder: z.enum(EMPLOYEE_DOCUMENT_FOLDERS),
  title: z.string().max(200),
  documentDate: isoDate,
  note: z.string().max(1000).default(''),
})
/** An upload into the personnel file; „Ausfüllen“ of a Pflichtdokument links it in the same request ('' = none). */
export const employeeDocumentUploadSchema = employeeDocumentSchema.extend({
  requiredTypeId: z.union([z.literal(''), z.coerce.number().int().positive()]).default('').transform(value => (value === '' ? null : value)),
})
// „Gilt für“ of the PDF templates of „Vorlagen“ and of „Wissen“ (shared/domain/documentTargets.ts): the facilities chosen and the groups per
// facility; the service checks that they exist and fit together.
const targetFacilityIds = z.array(z.number().int().positive()).max(500)
/** A multipart flag: 'true' or 'false' (left out: false). */
const formFlag = z.enum(['true', 'false']).optional().transform(value => value === 'true')
/**
 * Asked before saving an item of the Träger for several or all facilities: which of them lack its category name (or
 * subcategory name), server/services/categoryAdopt.ts.
 */
export const missingCategoriesSchema = z.object({
  scope: z.enum(DOCUMENT_SCOPES),
  facilityIds: targetFacilityIds.optional(),
  categoryName: z.string().max(100),
  subcategoryName: z.string().max(100).nullish(),
})
const targetGroups = z.array(z.object({ facilityId: z.number().int().positive(), groupIds: z.array(z.number().int().positive()).max(200) })).max(500)
/** A multipart field holding JSON, parsed and then checked with `schema`. */
const jsonField = <T extends z.ZodType>(schema: T) => z.string().max(100_000).transform((value, ctx) => {
  try {
    return JSON.parse(value) as unknown
  }
  catch {
    ctx.addIssue({ code: 'custom', message: 'invalid JSON' })
    return z.NEVER
  }
}).pipe(schema)
/**
 * „Wer sieht …?“: the checked boxes (shared/domain/audience.ts; empty = nur Träger). Whether the person may give it
 * (only the Träger without „Leitung“) is the service's.
 */
const audienceSchema = z.array(z.enum(AUDIENCE_KEYS)).max(AUDIENCE_KEYS.length * 2)
const LEGACY_LEVELS: readonly unknown[] = ['all', 'managers', 'provider']
/**
 * A page opened before 0158_audience still sends the old level `visibility` (all / managers / provider) instead of
 * `audience`: it counts exactly as the migration mapped it (all → all four, managers → Leitung, provider → none), so an
 * old tab never creates a restricted note, contact category, Vorlage or „Wissen“ entry for everyone. `audience`, when
 * sent too, wins; an unknown old level is refused (400). `asJson`: a multipart form, where `audience` is a JSON field.
 */
function withLegacyAudience<T extends z.ZodType>(schema: T, asJson = false) {
  return z.preprocess((value) => {
    if (value === null || typeof value !== 'object' || !('visibility' in value)) return value
    const { visibility, ...rest } = value as Record<string, unknown>
    if ('audience' in rest) return rest
    if (!LEGACY_LEVELS.includes(visibility)) return { ...rest, audience: visibility === undefined ? undefined : 'invalid' }
    const audience = audienceFromVisibility(visibility as 'all' | 'managers' | 'provider')
    return { ...rest, audience: asJson ? JSON.stringify(audience) : audience }
  }, schema)
}
// Print templates: the change of title, category, „Wer sieht ihn?“ (`audience`) and „Gilt für“, and the form fields of the upload (multipart,
// so all text; `facilityIds` and `groupTargets` as JSON). A facility's template names one of the facility's categories
// or subcategories (`categoryId`), a template of the Träger the category name and optionally a subcategory name (the
// service says which one is missing). A change without `scope` keeps „Gilt für“.
export const printTemplateSchema = withLegacyAudience(z.object({
  title: z.string().max(200),
  categoryId: z.number().int().positive().nullish(),
  categoryName: z.string().max(60).nullish(),
  subcategoryName: z.string().max(60).nullish(),
  audience: audienceSchema.nullish(),
  scope: z.enum(DOCUMENT_SCOPES).optional(),
  facilityIds: targetFacilityIds.optional(),
  groupTargets: targetGroups.optional(),
  // Also create the category where it is missing (the Träger, several or all facilities).
  createCategories: z.boolean().optional(),
}))
export const printTemplateFields = withLegacyAudience(z.object({
  title: z.string().max(200),
  categoryId: z.coerce.number().int().positive().optional(),
  categoryName: z.string().max(60).optional(),
  subcategoryName: z.string().max(60).optional(),
  audience: jsonField(audienceSchema).optional(),
  scope: z.enum(DOCUMENT_SCOPES).default('facility'),
  facilityIds: jsonField(targetFacilityIds).optional(),
  groupTargets: jsonField(targetGroups).optional(),
  createCategories: formFlag,
}), true)
/**
 * The new order of one list of „Vorlagen“, both kinds together: a subcategory of the facility, the entries directly in a
 * category („Allgemein“: the category's id), or null for „Vom Träger“ (PDF templates) or the Bögen without a category.
 */
export const templateOrderSchema = z.object({
  categoryId: z.number().int().positive().nullable(),
  entries: z.array(z.object({ type: z.enum(TEMPLATE_ENTRY_TYPES), id: z.number().int().positive() }).strict()).max(1000),
})
// The categories of a facility; `parentId` (only when creating) makes a subcategory of that category. A change keeps
// where the category sits: a `parentId` there is refused (400), as moving to another category is not offered.
// `confirmHidingForms`: the editor confirmed that Bögen in it would no longer be seen by some who fill them in.
const templateCategoryFields = z.object({
  name: z.string().max(60), audience: audienceSchema, confirmHidingForms: z.boolean().optional(),
}).strict()
export const templateCategoryUpdateSchema = withLegacyAudience(templateCategoryFields)
export const templateCategorySchema = withLegacyAudience(templateCategoryFields.extend({ parentId: z.number().int().positive().nullish() }))
/** Replacing the file sends the file alone. */
export const noFields = z.object({})

// Child attendance: clock times are minutes of the day (0–1439); the rules (planned pickup, pickup person) are the service's,
// so a missing planned pickup or pickup person passes here and gets the service's own hint.
const clockTime = z.number().int().min(0).max(1439)
const attendanceChild = { childId: z.number().int().positive(), date: isoDate }
const pickupChoice = z.union([
  z.object({ kind: z.enum(['contact', 'announcement']), id: z.number().int().positive() }),
  // A person typed by hand; an empty name passes here and gets the service's pickup_person_required.
  z.object({ kind: z.literal('other'), name: z.string().max(100), confirmedWith: z.string().max(100).optional() }),
])
/**
 * A parent meeting. The end after the start, the kind and the text lengths (trimmed) are the service's checks, so they
 * get its own hints; `note` is only accepted from Leitung and Träger (also the service's).
 */
export const parentMeetingSchema = z.object({
  date: isoDate,
  start: clockTime,
  end: clockTime.nullable(),
  // Checked by the service (400 meeting_kind_invalid), so a stale client gets its hint.
  kind: z.string().max(40).transform(value => value as MeetingKind),
  participants: z.string().max(1000),
  note: z.string().max(10_000).optional(),
})
/** A note in a child's record; the text's length and the educator are checked by the service, so a stale client gets its hint. */
export const childNoteSchema = z.object({
  date: isoDate,
  text: z.string().max(10_000),
  educatorEmployeeId: z.union([z.number().int().positive(), z.literal('keep')]).nullable(),
  confidential: z.boolean().optional(),
})
export const attendanceDayQuery = z.object({ date: isoDate })
export const attendanceHistoryQuery = z.object({ childId: z.coerce.number().int().positive(), date: isoDate })
export const attendanceArriveSchema = z.object({
  ...attendanceChild, time: clockTime, plannedPickup: clockTime.nullish(), broughtBy: z.string().max(100).optional(),
})
export const attendanceLeaveSchema = z.object({ ...attendanceChild, time: clockTime, pickup: pickupChoice.nullish() })
export const attendanceAnnouncementSchema = z.object({
  ...attendanceChild, name: z.string().max(100).default(''), announcedBy: z.string().max(100).default(''),
  contactId: z.number().int().positive().nullish(),
})
export const groupMergeSchema = z.object({ date: isoDate, groupIds: z.array(z.number().int().positive()).max(50) })
export const attendanceAbsenceSchema = z.object({
  childId: z.number().int().positive(), from: isoDate, to: isoDate, kind: z.enum(['sick', 'vacation', 'excused']).nullable(),
})
export const attendanceDaySchema = z.object({
  ...attendanceChild,
  plannedPickup: clockTime.optional(),
  broughtBy: z.string().max(100).optional(),
  note: z.string().max(2000).optional(),
  // Ticks by meal id (JSON keys are text); whether the meal is one of the day is checked by the service.
  meals: z.record(z.string().regex(/^[1-9]\d{0,9}$/), z.boolean().nullable()).optional(),
})
export const attendanceStaySchema = z.object({ arrived: clockTime, left: clockTime.nullable(), pickup: pickupChoice.optional() })
export const attendanceMonthQuery = monthParams
export const attendanceMonthRemarkSchema = z.object({
  childId: z.number().int().positive(), month: z.string().regex(/^\d{4}-\d{2}$/), remark: z.string().max(500),
})
/** § 34 IfSG: a new case. The disease, its kind and the date rule are checked against the facility's rules by the service. */
export const ifsgCaseSchema = z.object({
  childId: z.number().int().positive(), date: isoDate, disease: z.string().min(1).max(60),
  kind: z.enum(['sick', 'carrier', 'household']), onsetDate: isoDate, ruleVariant: z.string().max(60).nullable(),
  ruleDate: isoDate.nullable(),
})
/** § 34 IfSG: a change of a case (left out = kept). */
export const ifsgCaseUpdateSchema = z.object({
  onsetDate: isoDate.optional(), ruleVariant: z.string().max(60).nullable().optional(), ruleDate: isoDate.nullable().optional(),
  healthOfficeNotifiedOn: isoDate.nullable().optional(), physicianReported: z.boolean().optional(), ended: z.boolean().optional(),
})
/** § 34 IfSG: the readmission's form fields (multipart, as text). */
export const ifsgReadmitFields = z.object({
  readmittedOn: isoDate, note: z.string().max(1000).default(''),
  confirmEarly: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
})
/** § 34 IfSG: the facility's setting and its health office. */
export const ifsgSettingsSchema = z.object({
  requireAttest: z.boolean(), healthOfficeName: z.string().max(200).default(''), healthOfficePhone: z.string().max(100).default(''),
})
/** § 34 IfSG: a local rule of the health office (null or left out = the RKI value); proof and rules checked by the service too. */
export const ifsgLocalRuleSchema = z.object({
  name: z.string().max(200).nullish(), notifiable: z.boolean().nullish(), text: z.string().max(2000).nullish(),
  rules: z.array(z.object({
    anchor: z.enum(['onset', 'rash', 'antibiotic', 'symptom_end', 'jaundice', 'gland_swelling', 'treatment', 'last_contact', 'prophylaxis']),
    days: z.number().int().min(0).max(365), label: z.string().max(100).default(''), condition: z.string().max(200).optional(),
  })).max(3).nullish(),
  proof: z.enum(['none', 'parent_declaration', 'medical_certificate', 'health_office']).nullish(), notify: z.boolean().nullish(),
  householdText: z.string().max(2000).nullish(), householdExclusion: z.boolean().nullish(), note: z.string().max(2000).nullish(),
  hint: z.string().max(1000).nullish(),
})
/** § 34 IfSG: the key of a disease of the rules (RKI or local). */
export const ifsgKeyParams = z.object({ key: z.string().regex(/^[a-z0-9_]{1,60}$/) })
/** § 34 IfSG: apply a preset; existing local rows only with `overwrite`. */
export const ifsgPresetSchema = z.object({ preset: z.enum(['rki', 'rnk_2024']), overwrite: z.boolean().default(false) })
/** § 34 IfSG: the health office was informed of a cluster of this disease on that day. */
export const ifsgClusterAckSchema = z.object({ disease: z.string().regex(/^[a-z0-9_]{1,60}$/), acknowledgedOn: isoDate })
/** § 34 IfSG: the form field of a health office document upload. */
export const ifsgDocumentFields = z.object({ title: z.string().max(200).default('') })
/** The sort order of the child lists of a facility. */
export const childSortSchema = z.object({ sort: z.enum(CHILD_SORTS) })
/** The attendance settings of a facility. The recording start is checked by the service, which answers invalid_date. */
export const attendanceSettingsSchema = z.object({ recordBroughtBy: z.boolean(), attendanceSince: z.string().nullable() })
/**
 * A new meal or a change of one from a day on. Name, time and day are checked by the service (meal_name_required,
 * meal_name_too_long, attendance_time_invalid, invalid_date, meal_valid_from_past), so the answers are in German.
 */
export const mealSchema = z.object({ name: z.string().max(200), time: z.number(), validFrom: z.string() })
/** The day from which a meal is gone (body or query). */
export const mealRemoveSchema = z.object({ validFrom: z.string() })

// Group book (weekly overview): the date rules (Monday to Friday) and the group rights are the service's.
const groupBookText = z.string().max(5000)
/** Without `groupId` the viewer's own group (or the first one the viewer sees). */
export const groupBookWeekQuery = z.object({ groupId: z.coerce.number().int().positive().optional(), date: isoDate })
export const groupBookWeekSchema = z.object({ groupId: z.number().int().positive(), weekStart: isoDate, text: groupBookText })
export const groupBookDaySchema = z.object({ groupId: z.number().int().positive(), date: isoDate, text: groupBookText })
export const groupBookHistoryQuery = z.object({
  groupId: z.coerce.number().int().positive(), field: z.enum(['week', 'day']), date: isoDate,
})

/** „Zur Kenntnis genommen“ of plan warnings (a condensed line marks all its days); the key's format is checked by the service. */
const warningAckKey = z.string().min(1).max(300)
export const warningAcksSchema = z.object({
  items: z.array(z.object({ key: warningAckKey, signature: z.string().max(100) })).min(1).max(1000),
})
export const warningAckKeysSchema = z.object({ keys: z.array(warningAckKey).min(1).max(1000) })

/**
 * „Immer ausblenden…“: the rule it edits (`id`, null = a new one), kind, scope, the warning's day and the end; which
 * fields a kind needs (and the legal kinds) the service checks, the numbers it takes from that day's warning (any sent
 * along are dropped).
 */
const ruleId = z.number().int().positive().nullable()
export const warningRuleSchema = z.object({
  id: ruleId,
  kind: z.string().min(1).max(40),
  employeeId: ruleId,
  weekday: z.number().int().min(0).max(6).nullable(),
  groupId: ruleId,
  coverageRuleId: ruleId,
  variant: z.string().max(10).nullable(),
  date: isoDate,
  until: isoDate.nullable(),
})

/** The key of an item of „Was noch fehlt“ in the address; the service checks that it is known. */
export const setupItemParams = z.object({ key: z.string().min(1).max(60) })

// Cash book (Kasse): amounts are integer cents (the client parses „12,50“). Name, start balance, date, amount and
// purpose are checked by the services (cash_box_name_required, cash_amount_invalid, cash_date_future …), so the answers
// are in German.
const cashFacts = { date: z.string().max(20), cents: z.number(), purpose: z.string().max(1000) }
export const cashBoxSchema = z.object({
  name: z.string().max(200),
  kind: z.enum(['cash', 'account']),
  groupId: z.number().int().positive().nullable(),
  startYear: z.number().int().min(2000).max(2100),
  startMonth: z.number().int().min(1).max(12),
  startBalance: z.number(),
})
export const cashBoxUpdateSchema = cashBoxSchema.extend({ archived: z.boolean() })
/** „Endgültig löschen“ of an archived box: `confirm` is the box name typed by hand (anything else, or nothing, is 400 cash_box_confirm_mismatch). */
export const cashBoxPurgeSchema = z.object({ confirm: z.string().max(200).catch('') }).catch({ confirm: '' })
export const cashMonthParams = idParams.extend(monthParams.shape)
export const cashEntrySchema = z.object({ boxId: z.number().int().positive(), direction: z.enum(['in', 'out']), ...cashFacts })
export const cashFactsSchema = z.object(cashFacts)
export const cashTransferSchema = z.object({
  fromBoxId: z.number().int().positive(), toBoxId: z.number().int().positive(), ...cashFacts,
})
export const cashPurposeQuery = z.object({ q: z.string().max(200).default('') })
/** Closing a month; whether it may be closed is checked by the service (cash_close_not_over …). */
export const cashCloseSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) })
/** Reopening: the reason (1–200 chars) is checked by the service (cash_reopen_reason_invalid). */
export const cashReopenSchema = cashCloseSchema.extend({ reason: z.string().max(1000) })
/** The CSV file of a month or (without month) of the calendar year. */
export const cashCsvQuery = yearQuery.extend({ month: z.coerce.number().int().min(1).max(12).optional() })

// Form templates („Bögen“): name (1–80, unique per kind) and content are checked by the service
// (form_template_name_too_long, form_content_invalid …), so the answers are in German.
const formKind = z.enum(FORM_KINDS as ['staff', 'child', 'team', 'accident', 'info', 'applicant'])
export const formTemplateQuery = z.object({ kind: formKind.optional() })
/** A category of the form templates: the name (checked by the service, 1–60) and, for a subcategory, its category. */
/**
 * `subject` is required for an accident template; the service checks it (form_subject_invalid). `categoryId` the
 * facility's category or subcategory to file it in (left out or null = none; the service checks it).
 */
export const formTemplateSchema = z.object({
  kind: formKind, name: z.string().max(200), selfAssessment: z.boolean().default(false), subject: z.string().max(20).nullish(),
  categoryId: z.number().int().positive().nullish(), confirmRestricted: z.boolean().optional(),
})
/** Any subset; `content` is the whole content as the editor holds it (new sections, items and options without ids). */
export const formTemplateUpdateSchema = z.object({
  name: z.string().max(200).optional(),
  archived: z.boolean().optional(),
  selfAssessment: z.boolean().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  confirmRestricted: z.boolean().optional(),
  content: z.unknown().optional(),
  expectedUpdatedAt: z.string().max(40).optional(),
})

/** The header of a staff talk; the limits (date, start 0–1439, text lengths) are checked by the service. */
export const staffTalkHeaderSchema = z.object({
  date: z.string().max(20),
  start: z.number().int().nullable(),
  participants: z.string().max(2000),
  period: z.string().max(500),
})
export const staffTalkSchema = staffTalkHeaderSchema.extend({
  employeeId: z.number().int(),
  templateIds: z.array(z.number().int()).max(50),
})
export const staffTalkQuery = z.object({ employeeId: z.coerce.number().int().positive() })
export const talkFormAddSchema = z.object({ templateId: z.number().int() })
export const formIdParams = z.object({ formId: z.coerce.number().int().positive() })
/** One stored state („Stand vom …“) in „Verlauf“ of a child form. */
export const formRevisionParams = formIdParams.extend({ revisionId: z.coerce.number().int().positive() })
/** A page of „Verlauf“: the revisions from `offset` on (newest first). */
export const formRevisionsQuery = z.object({ offset: z.coerce.number().int().min(0).max(1_000_000).default(0) })
/** The opening of a child form: the `updatedAt` of the state the viewer loaded (an ISO time as the server stores it). */
export const formOpenedSchema = z.object({ seenUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) })
/** The answers are checked against the form's own content; `expectedUpdatedAt` is the form's updatedAt the client loaded. */
export const formAnswersSchema = z.object({ answers: z.unknown(), expectedUpdatedAt: z.string().max(40) })
export const readReleaseSchema = z.object({ released: z.boolean() })
/** „Abgeben“ names the form's updatedAt the employee has seen (409 form_changed when the Leitung saved since). */
export const formSubmitSchema = z.object({ expectedUpdatedAt: z.string().max(40) })

/** The header of a child observation form; the limits (date, start 0–1439, text length) are checked by the service. */
const childFormHeaderSchema = z.object({
  date: z.string().max(20),
  start: z.number().int().nullable(),
  participants: z.string().max(2000),
})
/** A new child form: from a template with its header, or from a parent meeting of the child (its header is copied). */
export const childFormCreateSchema = z.union([
  z.object({ templateId: z.number().int(), parentMeetingId: z.number().int() }),
  childFormHeaderSchema.extend({ templateId: z.number().int() }),
])
/** The header of an accident report; the service checks it (date valid and not in the future, start 0–1439 …). */
const accidentHeaderSchema = z.object({
  date: z.string().max(20),
  start: z.number().int().nullable(),
  doctor: z.boolean(),
  unfit: z.boolean(),
  reportedOn: z.string().max(20).nullable(),
})
/** A new accident report from a template of the person's subject. */
export const accidentCreateSchema = accidentHeaderSchema.extend({ templateId: z.number().int() })
/** Saving an accident report: header and all answers, with the form's updatedAt the client loaded. */
export const accidentSaveSchema = accidentHeaderSchema.extend({ answers: z.unknown(), expectedUpdatedAt: z.string().max(40) })
/** Saving a child form: header and all answers, with the form's updatedAt the client loaded. */
export const childFormSaveSchema = childFormHeaderSchema.extend({
  answers: z.unknown(),
  expectedUpdatedAt: z.string().max(40),
})
/**
 * The form fields next to the file of a filled PDF template stored as an observation: the template and the day, or the
 * parent meeting it is for (its day is taken); the service checks the day and the meeting.
 */
export const childFormPdfFields = z.object({
  templateId: z.coerce.number().int().positive(),
  date: z.string().max(20).optional(),
  parentMeetingId: z.coerce.number().int().positive().optional(),
})
/** „Bearbeiten“ of a PDF observation: next to the file the last change the saver had loaded (409 form_changed otherwise). */
export const childFormPdfReplaceFields = z.object({ expectedUpdatedAt: z.string().max(40) })
/**
 * The header of a team meeting; the limits (date, start 0–1439, text lengths, the group, the chosen participants) are
 * checked by the service.
 */
const teamMeetingHeaderSchema = z.object({
  date: z.string().max(20),
  start: z.number().int().nullable(),
  groupId: z.number().int().nullable(),
  participants: z.string().max(2000),
  recorder: z.string().max(1000),
  participantIds: z.array(z.number().int()).max(200),
})
export const teamMeetingCreateSchema = teamMeetingHeaderSchema.extend({ templateId: z.number().int() })
/** Saving a team meeting: header and all answers, with the form's updatedAt the client loaded. */
export const teamMeetingSaveSchema = teamMeetingHeaderSchema.extend({
  answers: z.unknown(),
  expectedUpdatedAt: z.string().max(40),
})
/**
 * The list: a year (default the current one) and `groupId` (absent or empty = all, 0 = only the whole facility, else
 * that group).
 */
export const teamMeetingQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  groupId: z.preprocess(value => (value === '' ? undefined : value), z.coerce.number().int().min(0).optional()),
})
/**
 * A note of the facility; text (1–1000 after trimming), „gilt bis“, the group and whether the writer may choose the
 * audience „Sichtbar für“ are checked by the service. No default for the audience: absent, a new note is for everyone
 * and a change keeps the stored one; an old page's `visibility` is mapped (withLegacyAudience), so it never widens a note.
 */
export const noteInputSchema = withLegacyAudience(z.object({
  groupId: z.number().int().nullable(),
  validUntil: z.string().max(20).nullable(),
  text: z.string().max(5000),
  audience: audienceSchema.optional(),
}))
/**
 * The notes page: `group` (absent or empty = all, `facility` = only the whole facility, else a group id; that group's
 * notes and the facility's), `q` the search (trimmed, at most 100 chars; empty = no search).
 */
export const notesQuery = z.object({
  group: z.preprocess(
    value => (value === undefined || value === '' ? 'all' : value),
    z.union([z.enum(['all', 'facility']), z.coerce.number().int().positive()]),
  ),
  q: z.string().trim().max(100).default(''),
})
/** „Wieder öffnen“: the reason (1–200 chars) is checked by the service (team_meeting_reason_invalid). */
export const teamMeetingReopenSchema = z.object({ reason: z.string().max(1000) })
/** „Unterzeichnen“: at the tablet the person and their PIN (checked by the service); an account sends nothing. */
export const teamMeetingSignSchema = z.object({ employeeId: z.number().int().optional(), pin: z.string().max(20).optional() })
/** „Mitarbeiter freischalten“: the employees unlocked for the form from now on (all others are revoked). */
export const childFormEditorsSchema = z.object({ employeeIds: z.array(z.number().int()).max(500) })

// BEM (§ 167 Abs. 2 SGB IX): the lengths again in the service (trimmed), the order of the days there as well.
export const bemSentSchema = z.object({ invitedOn: isoDate })
export const bemAnswerSchema = z.object({ answer: z.enum(BEM_ANSWERS), date: isoDate })
export const bemCompleteSchema = z.object({ date: isoDate })
export const bemStepSchema = z.object({
  date: isoDate, participants: z.string().max(BEM_LIMITS.participants + 100), text: z.string().max(BEM_LIMITS.text + 100),
  status: z.enum(BEM_MEASURE_STATUSES).nullable(),
})
export const bemStepCreateSchema = bemStepSchema.extend({ kind: z.enum(BEM_STEP_KINDS) })
export const bemSettingsSchema = z.object({ text: z.string().max(BEM_LIMITS.invitationText + 100) })

// The address book („Kontakte“): the lengths as in the form; e-mail, website and the category are checked by the service.
const contactText = (limit: number) => z.string().max(limit)
// A contact, with „Gilt für“ (left out on create: the facility's own; on a change: as it is).
export const contactSchema = withLegacyAudience(z.object({
  scope: z.enum(DOCUMENT_SCOPES).optional(),
  facilityIds: targetFacilityIds.optional(),
  groupTargets: targetGroups.optional(),
  createCategories: z.boolean().optional(),
  categoryId: nullableId.optional(),
  categoryName: z.string().max(CONTACT_LIMITS.categoryName).nullable().optional(),
  organisation: contactText(CONTACT_LIMITS.organisation),
  person: contactText(CONTACT_LIMITS.person),
  role: contactText(CONTACT_LIMITS.role),
  phone: contactText(CONTACT_LIMITS.phone),
  mobile: contactText(CONTACT_LIMITS.mobile),
  email: contactText(CONTACT_LIMITS.email),
  street: contactText(CONTACT_LIMITS.street),
  postalCode: contactText(CONTACT_LIMITS.postalCode),
  city: contactText(CONTACT_LIMITS.city),
  website: contactText(CONTACT_LIMITS.website),
  note: contactText(CONTACT_LIMITS.note),
  audience: audienceSchema,
}))
export const contactCategorySchema = withLegacyAudience(z.object({
  name: z.string().max(CONTACT_LIMITS.categoryName), audience: audienceSchema.optional(),
}))

// „Wissen“: an entry as multipart form fields (all strings; the PDF of a file entry as `file`). The service checks the
// lengths (title, description, text), the link, „Stand vom“ and the category with its own German messages, so the
// limits here only keep out what is far too big.
export const knowledgeEntryFields = withLegacyAudience(z.object({
  kind: z.enum(KNOWLEDGE_KINDS),
  title: z.string().max(KNOWLEDGE_LIMITS.title + 100),
  description: z.string().max(KNOWLEDGE_LIMITS.description + 100).default(''),
  asOf: z.string().max(20).default(''),
  url: z.string().max(KNOWLEDGE_LIMITS.url + 100).default(''),
  body: z.string().max(FORM_LIMITS.textAnswerHtml + 1000).default(''),
  needsConfirmation: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  categoryId: z.coerce.number().int().positive().optional(),
  categoryName: z.string().max(KNOWLEDGE_LIMITS.categoryName).optional(),
  subcategoryName: z.string().max(KNOWLEDGE_LIMITS.categoryName).optional(),
  audience: jsonField(audienceSchema).optional(),
  // Creating: the facility's own unless named; changing: without it „Gilt für“ stays as it is.
  scope: z.enum(DOCUMENT_SCOPES).optional(),
  facilityIds: jsonField(targetFacilityIds).optional(),
  groupTargets: jsonField(targetGroups).optional(),
  createCategories: formFlag,
}), true)
// A change keeps where the category sits: a `parentId` there is refused (400).
const knowledgeCategoryFields = z.object({
  name: z.string().max(KNOWLEDGE_LIMITS.categoryName), audience: audienceSchema,
}).strict()
export const knowledgeCategoryUpdateSchema = withLegacyAudience(knowledgeCategoryFields)
export const knowledgeCategorySchema = withLegacyAudience(knowledgeCategoryFields.extend({ parentId: z.number().int().positive().nullish() }))
/** ▲/▼ in „Wissen“: the new order of one list – a subcategory, a category's own entries (its id), or null for „Vom Träger“. */
export const knowledgeOrderSchema = z.object({
  categoryId: z.number().int().positive().nullable(),
  ids: z.array(z.number().int().positive()).max(500),
})
/**
 * „Gelesen und verstanden“: the version the reader was shown, and at the tablet the person and their PIN (an own account
 * confirms for its linked employee).
 */
export const knowledgeConfirmSchema = z.object({
  version: z.number().int().positive(), employeeId: z.number().int().positive().optional(), pin: z.string().max(10).optional(),
})

// Schulbezirke: a whole list to save (it replaces the stored one). The service checks the rows' meaning (street given,
// both numbers or none, from ≤ to, the code) and the schools with its own messages.
const L = SCHOOL_DISTRICT_LIMITS
const houseNumber = z.number().int().min(0).max(L.maxNumber).nullable()
const houseSuffix = z.string().max(1)
export const schoolDistrictListSchema = z.object({
  name: z.string().max(L.maxListName),
  asOf: z.string().max(L.maxAsOf),
  rows: z.array(z.object({
    street: z.string().max(L.maxStreet),
    fromNo: houseNumber, fromSuffix: houseSuffix, toNo: houseNumber, toSuffix: houseSuffix,
    side: z.enum(DISTRICT_SIDES),
    district: z.string().max(L.maxCode),
    flags: z.array(z.enum(DISTRICT_FLAGS)).max(DISTRICT_FLAGS.length),
    note: z.string().max(L.maxNote),
  })).max(L.maxRows),
  districts: z.array(z.object({
    code: z.string().max(L.maxCode), name: z.string().max(L.maxName), contactId: z.number().int().positive().nullable(),
  })).max(L.maxDistricts),
})
/** „Übernehmen“: the school of the child's district as its „künftige Schule“ (the one the page showed). */
export const adoptDistrictSchoolSchema = z.object({ contactId: z.number().int().positive() })

// „Zum Unterschreiben senden“ (multipart: the fields as text; the PDF as filled in before sending is optional).
export const signRequestFields = z.object({
  title: z.string().max(SIGN_REQUEST_TITLE_MAX),
  sourceKind: z.enum(['template', 'document']),
  sourceId: z.coerce.number().int().positive(),
  // The employees as „3,5,8“.
  recipients: z.string().max(5000).refine(text => parseRecipientIds(text) !== null).transform(text => parseRecipientIds(text)!),
  folder: z.enum(EMPLOYEE_DOCUMENT_FOLDERS),
  dueDate: z.union([z.literal(''), isoDate]).default('').transform(value => (value === '' ? null : value)),
  note: z.string().max(SIGN_REQUEST_NOTE_MAX).default(''),
  // „Als Pflichtdokument … ablegen“ ('' = none).
  requiredTypeId: z.union([z.literal(''), z.coerce.number().int().positive()]).default('').transform(value => (value === '' ? null : value)),
})
/** „Erinnern“ and „Zurückziehen“: one recipient, or (null) every open one of the request. */
export const signRequestRecipientSchema = z.object({ recipientId: z.number().int().positive().nullable().default(null) })
/** „Nicht unterschreiben“ with a reason (the service checks 1 to DECLINE_REASON_MAX characters after trimming). */
export const signDeclineSchema = z.object({ reason: z.string().max(DECLINE_REASON_MAX + 100) })
/** Mitarbeitende → Unterschriften opened: the returns are seen up to `seenAt`, the `listedAt` of the list shown (ISO). */
export const signReturnsSeenSchema = z.object({ seenAt: z.iso.datetime({ offset: true }) })

// „Infogespräche & Hospitationen“: the shapes; lengths, dates and e-mail are checked by the service (shared/domain/visits.ts,
// German messages), so the limits here only keep oversized bodies out.
const visitText = z.string().max(3000)
const visitMinutes = z.number().int().nullable()
/** An info visit; `status` only open or declined. */
export const infoVisitSchema = z.object({
  visitDate: z.string().max(20), visitStart: visitMinutes, familyName: visitText, phone: visitText, email: visitText,
  childFirstName: visitText, childLastName: visitText, childBirthDate: z.string().max(20).nullable(), desiredStart: z.string().max(20).nullable(),
  guidedByEmployeeId: z.number().int().positive().nullable(), guidedByName: visitText, notes: visitText,
  status: z.enum(['open', 'declined']).optional(),
})
/** An applicant with its days (at most 30, checked by the service). */
export const applicantVisitSchema = z.object({
  name: visitText, phone: visitText, email: visitText, kind: z.string().max(20), notes: visitText,
  mentorEmployeeId: z.number().int().positive().nullable(),
  days: z.array(z.object({ date: z.string().max(20), from: visitMinutes, to: visitMinutes })).max(100),
  status: z.enum(['open', 'declined']).optional(),
})
/** „Als Vormerkung übernehmen“: the child's birth date and the document type for the documents. */
export const infoVisitTakeOverSchema = z.object({ birthDate: isoDate, documentTypeId: z.number().int().positive().nullable() })
/** „Einstellen“: short name, start, weekly hours, group and the folder for the documents. */
export const applicantHireSchema = z.object({
  shortName: z.string().max(10), validFrom: isoDate, weeklyMinutes, groupId: groupIdSchema,
  folder: z.enum(EMPLOYEE_DOCUMENT_FOLDERS).nullable(),
})
/** A new form of a visit from a template. */
export const visitFormCreateSchema = z.object({ templateId: z.number().int().positive() })
/** The form field of a document upload of a visit (left out: the file's name). */
export const visitDocumentFields = z.object({ title: z.string().max(400).optional() })

/**
 * Mehr → Zugriffsprotokoll: the filters (all optional; the service fills in the last 30 days), `actor` and `subject`
 * a part of the name, `group` the „Art“, `facilityId` one facility, `page` from 1. `print=1`: the printout's request
 * (the whole filtered view, logged as an output like the Excel file).
 */
export const accessLogQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  actor: z.string().trim().max(100).optional(),
  subject: z.string().trim().max(100).optional(),
  group: z.enum(ACCESS_GROUPS).optional(),
  facilityId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  print: z.enum(['1']).optional(),
})

// ---- Hygieneplan (server/services/hygiene.ts checks what is left: empty names and texts, the facility) ----
/** A Bereich's name (trimmed by the service; empty is 400 hygiene_name_required). */
export const hygieneAreaSchema = z.object({ name: z.string().max(HYGIENE_AREA_NAME_MAX * 2) })
/** A task: its Bereich (of the same facility, else 404), text and Häufigkeit. */
export const hygieneTaskSchema = z.object({
  areaId: z.number().int().positive(),
  text: z.string().max(HYGIENE_TASK_TEXT_MAX * 2),
  frequency: z.enum(HYGIENE_FREQUENCIES),
})
/** „Erledigt“ at the tablet: the task and, optionally, the time it was done („9:40“; empty: now). */
export const hygieneTickSchema = z.object({ taskId: z.number().int().positive(), time: z.string().max(10).nullish() })
/** „Nachtragen“ in the office: the task, the day, who did it and optionally the time. */
export const hygieneBackfillSchema = hygieneTickSchema.extend({ date: isoDate, employeeId: z.number().int().positive() })

// ---- Betreuungskosten (server/services/careFees.ts); ranges and lists are checked by the service. ----
const cents = z.number().int()
export const careFeeVersionSchema = z.object({
  validFrom: isoDate, parentFeeCents: cents, mealFeeCents: cents, mealsIncluded: z.boolean(),
})
export const careFeeVersionCreateSchema = careFeeVersionSchema.extend({ careTypeId: z.number().int().positive() })
export const careFeeMonthModeSchema = z.object({ monthMode: z.string().max(20) })
/** A care type or a price of a facility (/api/facilities/[id]/care-types/[itemId], …/care-fees/[itemId]). */
export const facilityItemParams = idParams.extend({ itemId: z.coerce.number().int().positive() })
const letterText = z.string().max(400)
const letterItems = z.array(z.string().max(20)).max(20)
/** The texts of a letter or of the standard text (plain text; kinds, lengths and placeholders: the service). */
const letterLines = z.array(z.object({ kind: z.string().max(20), text: z.string().max(4000) })).max(100)
export const letterSettingsSchema = z.object({
  name: letterText, address: letterText, phone: letterText, email: letterText, website: letterText, bank: letterText,
  iban: letterText, bic: letterText, extra: letterText, place: letterText, signer: letterText,
  headItems: letterItems, senderItems: letterItems, footItems: letterItems,
  margins: z.object({ top: z.number().int(), bottom: z.number().int(), left: z.number().int(), right: z.number().int() }),
  careFeeTexts: letterLines.nullish(), certificateTexts: letterLines.nullish(),
})
/** The year of the letter and, for „Beträge für diesen Zeitraum berechnen“, the period changed by hand (both or none). */
export const careFeeDraftQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  from: isoDate.optional(),
  to: isoDate.optional(),
})
export const careFeeLetterSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  from: isoDate, to: isoDate, letterDate: isoDate,
  address: z.string().max(4000), salutation: z.string().max(4000), childWord: z.string().max(20),
  parentTotalCents: cents, monthlyParentCents: cents, mealTotalCents: cents, monthlyMealCents: cents, mealsIncluded: z.boolean(),
  mealsOnTopMonthlyCents: cents.default(0), mealsOnTopMonths: z.string().max(200).default(''),
  place: letterText, signer: letterText, replace: z.boolean().optional(),
  // The final texts (a page still open from before them sends none: the server words the letter from the values).
  texts: z.object({ head: z.string().max(4000), sender: z.string().max(4000), foot: z.string().max(4000), lines: letterLines }).optional(),
})
/** „Bescheinigungen drucken“: the year of the list; one child to print; the letters of the common print page. */
export const careFeeBulkQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) })
export const careFeeBulkPrintSchema = z.object({
  childId: z.number().int().positive(), year: z.number().int().min(2000).max(2100), letterDate: isoDate,
  // The letter that „neu berechnen“ replaces; left out, one already printed stays as it is.
  replaceLetterId: z.number().int().positive().nullish(),
})
export const careFeeBatchQuery = z.object({
  ids: z.string().max(3000).regex(/^\d{1,9}(?:,\d{1,9})*$/).transform(ids => ids.split(',').map(Number))
    .refine(ids => ids.length <= CARE_FEE_BATCH_MAX),
})
/**
 * „Kinder übernehmen“: the ticked sheets as read from the file – each its table and the field of each column (null =
 * „nicht übernehmen“) –, which of them is the Hauptblatt and, for the import, the children to create (indexes into the
 * Hauptblatt's rows). One table alone (without `sheets`, as the page sent it before) is the Hauptblatt of one sheet.
 * The service checks the fields, the shape and the totals of all sheets again.
 */
const importCell = z.string().max(CHILD_IMPORT_LIMITS.maxCellChars)
const importTable = z.object({
  headings: z.array(importCell).min(1).max(CHILD_IMPORT_LIMITS.maxColumns),
  rows: z.array(z.array(importCell).max(CHILD_IMPORT_LIMITS.maxColumns)).min(1).max(CHILD_IMPORT_LIMITS.maxRows),
  lines: z.array(z.number().int().min(1).max(10_000_000)).max(CHILD_IMPORT_LIMITS.maxRows).optional(),
  mapping: z.array(z.string().max(40).nullable()).max(CHILD_IMPORT_LIMITS.maxColumns),
})
const importSheets = {
  sheets: z.array(importTable.extend({ name: z.string().max(200) })).min(1).max(CHILD_IMPORT_LIMITS.maxSheets),
  main: z.number().int().min(0).max(CHILD_IMPORT_LIMITS.maxSheets - 1),
}
const importInclude = { include: z.array(z.number().int().min(0)).max(CHILD_IMPORT_LIMITS.maxRows) }
// The bare importTable (the page before the sheets) only for a page still open across the update: remove it, and
// sheetsOf in server/services/childImport.ts, with the release after the one that brought the sheets.
export const childImportPreviewSchema = z.union([z.object(importSheets), importTable])
export const childImportSchema = z.union([z.object({ ...importSheets, ...importInclude }), importTable.extend(importInclude)])
