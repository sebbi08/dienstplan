import { and, eq, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { WARNING_TYPE_LABELS, type DataExportMark } from '../../shared/domain/dataExport'
import type { CareFeeLetterContent } from '../../shared/domain/careFees'
import { oldLetterLines, type LetterLine } from '../../shared/domain/letterTexts'
import { ackKeyEmployeeId } from '../../shared/domain/warningList'
import type { ChildContactDetails } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  accessLog, applicantVisitDays, careFeeLetters, letterSettings, applicantVisits, balanceAdjustments, bemProcesses, bemSteps, calendarEventEmployees, calendarEvents, cashLog,
  changeLog, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths, childAttendanceStays,
  childBankDetails, childConsentAnswers, childConsentChanges, childContacts, childDevelopmentDocs, childDocuments, childFormPdfEditors, childFormPdfs, childGroupChanges,
  childIfsgCases, childMoves, childNotes, childParentMeetings, childPickupAnnouncements, childPlannedMoves, children, contacts, contactTargetGroups,
  contactTargets, dayNotes, earlySickLeaves, employeeChildren, employeeDocuments, employeeEmergencyConsent, employeeEmergencyConsentLog,
  employeeEmergencyContactLog, employeeEmergencyContacts, employeeHours, employeePayroll, employeeRequirements, employees,
  employeeTrainings, entries, eventTrainingDays, facilityNotes, formAttachments, formEditors, formReads, formRevisions, forms,
  groupBookChanges, groupDayNotes, groupWeekNotes, helpOuts, hygieneSessions, hygieneTicks, ifsgDocuments, infoVisits, knowledgeConfirmations, knowledgeEntries,
  leaveEntitlements, leaveExtraDays, leaveForfeitReceipts, leavePlanners, leaveRequests, longAbsences, maternityCases, monthPlans,
  notifications, offlineStamps, onboardingChecklists, onboardingLog, onboardingSignatures, onboardingSteps, parentalLeaveBirths, parentalLeaves, planUndoSteps, printTemplates, releaseSnapshots,
  requiredInspectionLog, requiredInspections, schoolDistrictLists, schoolDistricts, setupHidden, signRequestRecipients, signRequests,
  signUnlocks, staffingOverrides, staffLists, staffTalkForms, staffTalks, teamMeetingParticipants, teamMeetings, terminalUnlocks,
  timeDayCredits, timeDayNotes, timeRecordChanges, timeRecords, twoFactorRecoveryCodes, userBundleOverrides, users, vacationStampDays, visitDocuments,
  warningAcks, warningRules, weekTemplateEntries, cashEntries,
} from '../db/schema'
import { contactDetailsOf } from './childContacts'
import { employeeSnapshotParts, undoStepsNaming, warningAckIds } from './employeeDeletion'

/**
 * The inventory of the Datenauskunft (Art. 15/20 DSGVO, server/services/dataExport.ts): every table that holds data
 * about a child (with its contacts, the parents' data), an employee (with their accounts), an applicant who was never
 * hired or a family of an Infogespräch without a child record, and how its rows are found.
 * tests/services/dataExport.test.ts walks the schema and fails for any column that points at a child, a contact, an
 * employee or an account (by foreign key or by its name) unless it is covered here – as the column an area selects by
 * (`via`, checked against the area's query), a pointer inside an exported row (`refs`, with why it needs no selection of
 * its own), a line of „Eigene Bearbeitungen“ (ACTOR_COLUMNS) or an exclusion with its reason (EXCLUDED_COLUMNS). It also
 * checks that every table the deletion of an employee (employeeDeletion.ts) or of a child (ON DELETE CASCADE) touches
 * is exported here. Every column of an area's table is exported (the generic engine reads them all); only files
 * (`files`, into the folder „Dokumente“) and secrets (`secret`: „gesetzt“/„nicht gesetzt“) are not written as values.
 */

export type ExportKind = 'child' | 'employee' | 'applicant' | 'infoVisit'

/** Whose data: the child's records, an employee and/or their accounts, an applicant, or a family of an Infogespräch. */
export interface ExportContext {
  db: Db
  kind: ExportKind
  /** The child's records: the chosen one and those linked to it by moves (child_moves), oldest first. */
  childIds: number[]
  /** The employee (null: an account without employee, or another kind). */
  employeeId: number | null
  /** The accounts: the employee's, or the chosen account. */
  userIds: number[]
  /** The applicant chosen on its own (never hired). */
  applicantId: number | null
  /** The Infogespräch chosen on its own (no child record). */
  infoVisitId: number | null
  /** Names to look for in shared texts (group book, team minutes, notes, plan infos); null = no name search. */
  namePattern: RegExp | null
  /** The display name of the employee (tablet entries of a person without account name them so). */
  personName: string
  /** Results computed once per export (id lists of forms, meetings …). */
  memo: Map<string, unknown>
}

export interface FileSpec {
  /** The blob column (not read with the rows; each file is read on its own when the ZIP is written). */
  blob: string
  /** The MIME type of a row's file (a column, or fixed). */
  mime: (row: ExportRow) => string
  /**
   * The readable file name without extension (dates, kind, title …); `show` gives a column as the Übersicht shows it
   * (the name behind an id, the German word of a key).
   */
  name: (row: ExportRow, show: (key: string) => string) => string
}

export type ExportRow = Record<string, unknown>

export interface AreaSpec {
  /** Unique within the export kind; the CSV file's name. */
  key: string
  /** The heading in the Übersicht. */
  title: string
  /** The part of the Übersicht it is listed under. */
  section: string
  table: SQLiteTable
  /** The columns rows are found by (for the coverage test, which checks that the query uses them). */
  via: string[]
  /** Pointer columns to a child, contact, employee, account or exported row that select nothing here, with why. */
  refs?: Record<string, string>
  /** Which rows; null = none for this person. */
  where: (ctx: ExportContext) => SQL | null
  /** A check in code after reading (the name search over shared texts). */
  filter?: (row: ExportRow, ctx: ExportContext) => boolean
  /** Changes a row after reading (only the person's part of a shared JSON) and fills the `computed` columns. */
  transform?: (row: ExportRow, ctx: ExportContext) => void
  /** Columns computed for reading (not stored), filled by `transform`. */
  computed?: { key: string; label: string }[]
  /** Raw columns the Übersicht leaves out, as a computed column shows them readably (the CSV and the JSON keep them). */
  overviewHidden?: string[]
  /** Columns written as „gesetzt“ / „nicht gesetzt“ only. */
  secret?: string[]
  files?: FileSpec
  /** A mark for every row of the area. */
  mark?: DataExportMark
  /** A mark of single rows. */
  rowMark?: (row: ExportRow, ctx: ExportContext) => DataExportMark | null
  /**
   * Free-text columns of the child's own rows: a row whose text names another child of the same facilities is marked
   * „andere Personen“ (the reverse name search, see otherChildrenPattern).
   */
  freeText?: string[]
  /** The order of the rows (default: the table's id). */
  orderBy?: SQLiteColumn[]
}

/**
 * `column IN (ids)`; for an empty list a condition that holds for no row but still names the column (SQLite would read
 * `IN ()` as an error in some versions; the coverage test reads the column from the query).
 */
export function anyOf(column: SQLiteColumn, ids: readonly number[]): SQL {
  return ids.length ? inArray(column, [...ids]) : sql`(${column} IS NULL AND 0)`
}

function memo<T>(ctx: ExportContext, key: string, compute: () => T): T {
  if (!ctx.memo.has(key)) ctx.memo.set(key, compute())
  return ctx.memo.get(key) as T
}

const ids = (rows: { id: number }[]) => rows.map(row => row.id)

/** The texts of a „Betreuungskosten-Bescheinigung“ as printed, one per line (a letter from before they were stored: its fixed wording). */
const letterLinesText = (row: Record<string, unknown>) =>
  (Array.isArray(row.texts) ? row.texts as LetterLine[] : oldLetterLines(row.content as CareFeeLetterContent)).map(line => line.text).join('\n')

/** Whole-word, case-insensitive search for the names (at least 3 letters each); null without one. */
export function namePattern(names: (string | null | undefined)[]): RegExp | null {
  const parts = [...new Set(names.map(name => name?.trim() ?? '').filter(name => name.length >= 3))]
  if (!parts.length) return null
  const escaped = parts.sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join('|')})(?![\\p{L}\\p{N}])`, 'iu')
}

/** The child's attendance days. */
const attendanceDayIds = (ctx: ExportContext) => memo(ctx, 'days', () =>
  ids(ctx.db.select({ id: childAttendanceDays.id }).from(childAttendanceDays).where(anyOf(childAttendanceDays.childId, ctx.childIds)).all()))

/** The child's info visits (taken over into the record), or the Infogespräch chosen on its own. */
const infoVisitIds = (ctx: ExportContext) => memo(ctx, 'infoVisits', () => [
  ...ids(ctx.db.select({ id: infoVisits.id }).from(infoVisits).where(anyOf(infoVisits.childId, ctx.childIds)).all()),
  ...(ctx.infoVisitId === null ? [] : [ctx.infoVisitId]),
])

/** The employee's applications (Bewerbung, Hospitation, Praktikum) that led to the employment, or the applicant chosen. */
const applicantIds = (ctx: ExportContext) => memo(ctx, 'applicants', () => [
  ...(ctx.employeeId === null ? [] : ids(ctx.db.select({ id: applicantVisits.id }).from(applicantVisits).where(eq(applicantVisits.employeeId, ctx.employeeId)).all())),
  ...(ctx.applicantId === null ? [] : [ctx.applicantId]),
])

/** The steps of the person's own Einarbeitungs-Checklisten. */
const onboardingChecklistIds = (ctx: ExportContext) => memo(ctx, 'onboarding', () => (ctx.employeeId === null ? [] :
  ids(ctx.db.select({ id: onboardingChecklists.id }).from(onboardingChecklists).where(eq(onboardingChecklists.employeeId, ctx.employeeId)).all())))
const onboardingStepIds = (ctx: ExportContext) => memo(ctx, 'onboardingSteps', () =>
  ids(ctx.db.select({ id: onboardingSteps.id }).from(onboardingSteps).where(anyOf(onboardingSteps.checklistId, onboardingChecklistIds(ctx))).all()))
/** The steps of colleagues the person signed as whoever explained them. */
const onboardingExplainedIds = (ctx: ExportContext) => memo(ctx, 'onboardingExplained', () => (ctx.employeeId === null ? [] :
  ctx.db.select({ id: onboardingSignatures.stepId }).from(onboardingSignatures)
    .where(and(eq(onboardingSignatures.employeeId, ctx.employeeId), eq(onboardingSignatures.role, 'explainer'))).all().map(row => row.id)))

const talkIds = (ctx: ExportContext) => memo(ctx, 'talks', () => (ctx.employeeId === null ? [] :
  ids(ctx.db.select({ id: staffTalks.id }).from(staffTalks).where(eq(staffTalks.employeeId, ctx.employeeId)).all())))

const talkFormIds = (ctx: ExportContext) => memo(ctx, 'talkForms', () =>
  ctx.db.select({ id: staffTalkForms.formId }).from(staffTalkForms).where(anyOf(staffTalkForms.talkId, talkIds(ctx))).all().map(row => row.id))

/**
 * The forms („Bögen“) of the person: the child's Bögen and accident reports (also of a taken-over info visit); the
 * employee's accident reports, staff talk forms and forms of their application; the forms of an applicant or of an
 * Infogespräch chosen on its own. Team minutes are found separately.
 */
const personFormsWhere = (ctx: ExportContext): SQL => or(
  anyOf(forms.childId, ctx.childIds),
  anyOf(forms.infoVisitId, infoVisitIds(ctx)),
  ctx.employeeId === null ? anyOf(forms.employeeId, []) : eq(forms.employeeId, ctx.employeeId),
  anyOf(forms.id, talkFormIds(ctx)),
  anyOf(forms.applicantVisitId, applicantIds(ctx)),
)!

export const personFormIds = (ctx: ExportContext) => memo(ctx, 'forms', () =>
  ids(ctx.db.select({ id: forms.id }).from(forms).where(personFormsWhere(ctx)).all()))

/** The person's accident reports: they name other people (witnesses, other children), so do their versions and photos. */
const accidentFormIds = (ctx: ExportContext) => memo(ctx, 'accidentForms', () => new Set(
  ids(ctx.db.select({ id: forms.id }).from(forms).where(and(anyOf(forms.id, personFormIds(ctx)), eq(forms.kind, 'accident'))).all())))

const formPdfIds = (ctx: ExportContext) => memo(ctx, 'formPdfs', () =>
  ids(ctx.db.select({ id: childFormPdfs.id }).from(childFormPdfs).where(anyOf(childFormPdfs.childId, ctx.childIds)).all()))

/** Every string of a stored value: a JSON document (form answers) is searched value by value, not as its raw text. */
export function textsOf(value: unknown): string[] {
  if (typeof value !== 'string' || value === '') return []
  if (value.startsWith('{') || value.startsWith('[')) {
    try {
      const found: string[] = []
      const walk = (node: unknown) => {
        if (typeof node === 'string') found.push(node)
        else if (Array.isArray(node)) node.forEach(walk)
        else if (node && typeof node === 'object') Object.values(node).forEach(walk)
      }
      walk(JSON.parse(value))
      return found
    }
    catch {
      return [value]
    }
  }
  return [value]
}

/** Whether a stored text names the person (the name search: whole words, case ignored). */
export function mentions(ctx: ExportContext, ...texts: unknown[]): boolean {
  const pattern = ctx.namePattern
  if (!pattern) return false
  return texts.some(text => textsOf(text).some(value => pattern.test(value)))
}

/** The groups the child was ever in (history, attendance days, the current group). */
const childGroupIds = (ctx: ExportContext) => memo(ctx, 'childGroups', () => {
  const found = new Set<number>()
  for (const row of ctx.db.select({ id: childGroupChanges.groupId }).from(childGroupChanges).where(anyOf(childGroupChanges.childId, ctx.childIds)).all()) {
    if (row.id !== null) found.add(row.id)
  }
  for (const row of ctx.db.selectDistinct({ id: childAttendanceDays.groupId }).from(childAttendanceDays).where(anyOf(childAttendanceDays.childId, ctx.childIds)).all()) {
    if (row.id !== null) found.add(row.id)
  }
  for (const row of ctx.db.select({ id: children.groupId }).from(children).where(anyOf(children.id, ctx.childIds)).all()) {
    if (row.id !== null) found.add(row.id)
  }
  return [...found]
})

/** The facilities of the person: every facility of the child's records; the employee's home and help-out facilities. */
const personFacilityIds = (ctx: ExportContext) => memo(ctx, 'facilities', () => {
  const found = new Set<number>()
  for (const row of ctx.db.select({ id: children.facilityId }).from(children).where(anyOf(children.id, ctx.childIds)).all()) found.add(row.id)
  for (const row of ctx.db.select({ id: infoVisits.facilityId }).from(infoVisits).where(anyOf(infoVisits.id, infoVisitIds(ctx))).all()) found.add(row.id)
  if (ctx.employeeId !== null) {
    for (const row of ctx.db.select({ id: employees.facilityId }).from(employees).where(eq(employees.id, ctx.employeeId)).all()) found.add(row.id)
    for (const row of ctx.db.selectDistinct({ id: helpOuts.facilityId }).from(helpOuts).where(eq(helpOuts.employeeId, ctx.employeeId)).all()) found.add(row.id)
  }
  return [...found]
})

/** The other children of the child's facilities (whose texts may name the child, and whose names the child's texts may hold). */
const otherChildIds = (ctx: ExportContext) => memo(ctx, 'otherChildren', () => (ctx.childIds.length === 0 && ctx.infoVisitId === null ? [] :
  ids(ctx.db.select({ id: children.id }).from(children)
    .where(and(anyOf(children.facilityId, personFacilityIds(ctx)), ctx.childIds.length ? notInArray(children.id, ctx.childIds) : undefined)).all())))

/**
 * The reverse name search (for a child or a family of an Infogespräch): first names (at least 3 letters) and full names
 * of the other children of the same facilities, without the child's own first name. A free text of the child's own rows
 * that holds one of them names another child (a sibling, a friend) and is marked „andere Personen“.
 */
export const otherChildrenPattern = (ctx: ExportContext): RegExp | null => memo(ctx, 'otherChildrenPattern', () => {
  if (ctx.kind !== 'child' && ctx.kind !== 'infoVisit') return null
  const own = new Set<string>()
  for (const row of ctx.db.select({ firstName: children.firstName }).from(children).where(anyOf(children.id, ctx.childIds)).all()) own.add(row.firstName.trim().toLowerCase())
  for (const row of ctx.db.select({ firstName: infoVisits.childFirstName }).from(infoVisits).where(anyOf(infoVisits.id, infoVisitIds(ctx))).all()) own.add(row.firstName.trim().toLowerCase())
  const names: string[] = []
  for (let start = 0, list = otherChildIds(ctx); start < list.length; start += 500) {
    for (const row of ctx.db.select({ firstName: children.firstName, lastName: children.lastName }).from(children)
      .where(inArray(children.id, list.slice(start, start + 500))).all()) {
      if (!own.has(row.firstName.trim().toLowerCase())) names.push(row.firstName)
      names.push(`${row.firstName} ${row.lastName}`)
    }
  }
  return namePattern(names)
})

/**
 * The team meetings that concern the person: the employee took part (team_meeting_participants), or their name occurs in
 * the participants, the Protokollführung or the minutes (also the child's name, in the facilities of its records).
 */
export const teamMeetingIds = (ctx: ExportContext) => memo(ctx, 'teamMeetings', () => {
  const found = new Set<number>()
  if (ctx.employeeId !== null) {
    for (const row of ctx.db.select({ id: teamMeetingParticipants.meetingId }).from(teamMeetingParticipants)
      .where(eq(teamMeetingParticipants.employeeId, ctx.employeeId)).all()) found.add(row.id)
  }
  if (ctx.namePattern) {
    const rows = ctx.db.select({
      id: teamMeetings.id, participants: teamMeetings.participants, recorder: teamMeetings.recorder, answers: forms.answers,
    }).from(teamMeetings).innerJoin(forms, eq(forms.id, teamMeetings.formId))
      .where(anyOf(teamMeetings.facilityId, personFacilityIds(ctx))).all()
    for (const row of rows) if (mentions(ctx, row.participants, row.recorder, row.answers)) found.add(row.id)
  }
  return [...found].sort((a, b) => a - b)
})

const teamMinuteFormIds = (ctx: ExportContext) => memo(ctx, 'teamForms', () =>
  ctx.db.select({ id: teamMeetings.formId }).from(teamMeetings).where(anyOf(teamMeetings.id, teamMeetingIds(ctx))).all().map(row => row.id))

/** The release snapshots holding the employee, with the employee's part only (employeeDeletion.ts selects the same). */
const snapshotParts = (ctx: ExportContext): ReturnType<typeof employeeSnapshotParts> => memo(ctx, 'snapshots', () =>
  (ctx.employeeId === null ? new Map() : employeeSnapshotParts(ctx.db, ctx.employeeId)))

/** The user names of the person's accounts (the cash book names its actor so). */
const usernames = (ctx: ExportContext) => memo(ctx, 'usernames', () => (ctx.userIds.length === 0 ? [] :
  ctx.db.select({ username: users.username }).from(users).where(inArray(users.id, ctx.userIds)).all().map(row => row.username)))

const employeeIs = (column: SQLiteColumn) => (ctx: ExportContext) => (ctx.employeeId === null ? null : eq(column, ctx.employeeId))
const childIn = (column: SQLiteColumn) => (ctx: ExportContext) => anyOf(column, ctx.childIds)
const userIn = (column: SQLiteColumn) => (ctx: ExportContext) => (ctx.userIds.length ? anyOf(column, ctx.userIds) : null)

const MIME_PDF = () => 'application/pdf'
const date = (value: unknown) => (typeof value === 'string' ? value.slice(0, 10) : '')
const join = (...parts: unknown[]) => parts.filter(part => typeof part === 'string' && part.trim() !== '').join(' ')
const pad = (value: number) => String(value).padStart(2, '0')
const clock = (minutes: unknown) => (typeof minutes === 'number' ? `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}` : '')
const germanDay = (iso: unknown) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '')

/** Who changed the row last, as an account: shown by name; the account's own export lists it under „Eigene Bearbeitungen“. */
const EDITOR = 'Konto, das die Zeile angelegt oder geändert hat (Name wird genannt; beim Konto selbst unter „Eigene Bearbeitungen“)'
const EDITOR_EMPLOYEE = 'Mitarbeiter, der die Zeile angelegt oder geändert hat (Name wird genannt; beim Mitarbeiter unter „Eigene Bearbeitungen“)'
const IN_ROW = 'Verweis auf eine Zeile, die in dieser Auskunft schon steht'
const MENTIONS = 'Erwähnungen in gemeinsamen Texten (Namenssuche)'

/** The forms-related areas of the person's forms (personFormIds). */
function formAreas(section: string): AreaSpec[] {
  return [
    {
      key: 'boegen', title: 'Bögen, Gesprächsbögen und Unfallanzeigen', section, table: forms,
      via: ['childId', 'employeeId', 'infoVisitId', 'applicantVisitId', 'id'],
      refs: {
        parentMeetingId: IN_ROW, sourceFormId: 'der Bogen, aus dem dieser kopiert wurde (Mitarbeitergespräch derselben Person)',
        createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE,
      },
      where: personFormsWhere,
      // An accident report may name other children or witnesses.
      rowMark: row => (row.kind === 'accident' ? 'others' : null),
      freeText: ['answers'],
    },
    {
      key: 'bogen-anhaenge', title: 'Anhänge von Unfallanzeigen', section, table: formAttachments, via: ['formId'],
      refs: { uploadedByUserId: EDITOR, uploadedByEmployeeId: EDITOR_EMPLOYEE },
      where: ctx => anyOf(formAttachments.formId, personFormIds(ctx)),
      files: { blob: 'data', mime: row => String(row.mimeType), name: row => join(date(row.uploadedAt), 'Anhang', row.fileName) },
      // Photos and documents of an accident may show other children: marked like the report.
      rowMark: (row, ctx) => (accidentFormIds(ctx).has(row.formId as number) ? 'others' : null),
    },
    {
      key: 'bogen-verlauf', title: 'Verlauf der Bögen (frühere Antworten)', section, table: formRevisions, via: ['formId'],
      where: ctx => anyOf(formRevisions.formId, personFormIds(ctx)),
      // Earlier answers of an accident report name the same people as the report.
      rowMark: (row, ctx) => (accidentFormIds(ctx).has(row.formId as number) ? 'others' : null),
      freeText: ['answers'],
    },
    {
      key: 'bogen-freigaben', title: 'Freigaben zum Ausfüllen am Tablet', section, table: formEditors, via: ['formId'],
      refs: { employeeId: 'der freigeschaltete Mitarbeiter (Name wird genannt; bei ihm unter „Eigene Bearbeitungen“)' },
      where: ctx => anyOf(formEditors.formId, personFormIds(ctx)), mark: 'recipients',
    },
    {
      key: 'bogen-gelesen', title: 'Wer die Bögen zuletzt geöffnet hat', section, table: formReads, via: ['formId'],
      refs: { userId: 'das Konto, das ihn geöffnet hat (Empfänger)', employeeId: 'die Person am Tablet, die ihn geöffnet hat (Empfänger)' },
      where: ctx => anyOf(formReads.formId, personFormIds(ctx)), mark: 'recipients',
    },
  ]
}

/** The access log about the person (who opened, changed, printed … their data): the recipients of Art. 15 Abs. 1 lit. c. */
const ACCESS_TITLE = 'Zugriffsprotokoll: wer die Daten geöffnet, geändert, gedruckt oder exportiert hat'
const accessAbout = (where: (ctx: ExportContext) => SQL | null): AreaSpec => ({
  key: 'zugriffe', title: ACCESS_TITLE, section: 'Zugriffe und Empfänger',
  table: accessLog, via: ['subjectId'], refs: { actorUserId: 'das Konto, das zugegriffen hat (Empfänger)' },
  where, mark: 'recipients', orderBy: [accessLog.at, accessLog.id],
})

/** The Infogespräch (taken over into the child's record, or chosen on its own) and its documents. */
const INFO_VISIT_AREAS_SHARED: AreaSpec[] = [
  {
    key: 'infogespraech', title: 'Infogespräch vor der Vormerkung', section: 'Stammdaten', table: infoVisits, via: ['childId', 'id'],
    refs: { guidedByEmployeeId: 'wer das Gespräch geführt hat (Name wird genannt)', createdBy: EDITOR, updatedBy: EDITOR },
    where: ctx => or(anyOf(infoVisits.childId, ctx.childIds), anyOf(infoVisits.id, ctx.infoVisitId === null ? [] : [ctx.infoVisitId])) ?? null,
    freeText: ['notes'],
  },
  {
    key: 'infogespraech-dokumente', title: 'Unterlagen aus dem Infogespräch', section: 'Dokumente', table: visitDocuments, via: ['infoVisitId'],
    refs: { applicantVisitId: 'bei Unterlagen eines Infogesprächs leer', uploadedBy: EDITOR },
    where: ctx => anyOf(visitDocuments.infoVisitId, infoVisitIds(ctx)),
    files: { blob: 'data', mime: row => String(row.mimeType), name: row => join(date(row.uploadedAt), 'Infogespräch', row.title) },
  },
]

/** The application (Bewerbung, Hospitation, Praktikum) of a hired employee or of an applicant chosen on its own. */
const APPLICATION_AREAS: AreaSpec[] = [
  {
    key: 'bewerbung', title: 'Bewerbung, Hospitation oder Praktikum', section: 'Bewerbung', table: applicantVisits, via: ['employeeId', 'id'],
    refs: { mentorEmployeeId: 'die Mentorin / der Mentor (Name wird genannt)', createdBy: EDITOR, updatedBy: EDITOR },
    where: ctx => or(
      ctx.employeeId === null ? anyOf(applicantVisits.employeeId, []) : eq(applicantVisits.employeeId, ctx.employeeId),
      anyOf(applicantVisits.id, ctx.applicantId === null ? [] : [ctx.applicantId]),
    ) ?? null,
  },
  {
    key: 'bewerbung-termine', title: 'Termine der Bewerbung', section: 'Bewerbung', table: applicantVisitDays, via: ['visitId'],
    where: ctx => anyOf(applicantVisitDays.visitId, applicantIds(ctx)),
  },
  {
    key: 'bewerbung-unterlagen', title: 'Bewerbungsunterlagen', section: 'Bewerbung', table: visitDocuments, via: ['applicantVisitId'],
    refs: { infoVisitId: 'bei Bewerbungsunterlagen leer', uploadedBy: EDITOR },
    where: ctx => anyOf(visitDocuments.applicantVisitId, applicantIds(ctx)),
    files: { blob: 'data', mime: row => String(row.mimeType), name: row => join(date(row.uploadedAt), 'Bewerbung', row.title) },
  },
]

/** Appointments of the person's facilities whose title names the person (the name search). */
const calendarMentions = (section: string): AreaSpec => ({
  key: 'termine-erwaehnt', title: 'Termine, in deren Titel der Name vorkommt', section, table: calendarEvents, via: [],
  where: ctx => (ctx.namePattern ? anyOf(calendarEvents.facilityId, personFacilityIds(ctx)) : null),
  filter: (row, ctx) => mentions(ctx, row.title), mark: 'others', orderBy: [calendarEvents.date, calendarEvents.id],
})

/** Other children's records in the child's facilities whose texts name the child (S2: data about the child kept elsewhere). */
const OTHER_RECORDS: AreaSpec[] = [
  {
    key: 'erwaehnt-boegen', title: 'Bögen und Unfallanzeigen anderer Kinder, in denen der Name vorkommt', section: MENTIONS, table: forms, via: [],
    where: ctx => (ctx.namePattern ? and(anyOf(forms.childId, otherChildIds(ctx)), inArray(forms.kind, ['child', 'accident'])) ?? null : null),
    filter: (row, ctx) => mentions(ctx, row.answers), mark: 'others',
  },
  {
    key: 'erwaehnt-notizen', title: 'Notizen zu anderen Kindern, in denen der Name vorkommt', section: MENTIONS, table: childNotes, via: [],
    where: ctx => (ctx.namePattern ? anyOf(childNotes.childId, otherChildIds(ctx)) : null),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others',
    rowMark: row => (row.confidential ? 'confidential' : null),
  },
  {
    key: 'erwaehnt-elterngespraeche', title: 'Elterngespräche anderer Kinder, in denen der Name vorkommt', section: MENTIONS,
    table: childParentMeetings, via: [],
    where: ctx => (ctx.namePattern ? anyOf(childParentMeetings.childId, otherChildIds(ctx)) : null),
    filter: (row, ctx) => mentions(ctx, row.note, row.participants), mark: 'others',
    // The note of a parent meeting is for Leitung and Träger only.
    rowMark: row => (typeof row.note === 'string' && row.note.trim() ? 'confidential' : null),
  },
]

export const CHILD_AREAS: AreaSpec[] = [
  {
    key: 'stammdaten', title: 'Stammdaten der Kinderakte', section: 'Stammdaten', table: children, via: ['id'],
    refs: {
      keyEducatorId: 'Bezugserzieher (Name wird genannt; beim Mitarbeiter unter „Eigene Bearbeitungen“)',
      futureSchoolContactId: 'die künftige Schule aus dem Adressbuch (Name wird genannt)',
      masterUpdatedBy: EDITOR, familyUpdatedBy: EDITOR, contactsUpdatedBy: EDITOR, healthUpdatedBy: EDITOR, consentsUpdatedBy: EDITOR,
    },
    where: ctx => anyOf(children.id, ctx.childIds), freeText: ['note', 'allergies', 'healthNotes', 'medications', 'livesWith', 'careRequest', 'familyNote'],
  },
  {
    key: 'gruppenwechsel', title: 'Gruppen (Verlauf und geplante Wechsel)', section: 'Stammdaten', table: childGroupChanges, via: ['childId'],
    refs: { createdBy: EDITOR }, where: childIn(childGroupChanges.childId), orderBy: [childGroupChanges.id],
  },
  {
    key: 'einrichtungswechsel', title: 'Wechsel in eine andere Einrichtung', section: 'Stammdaten', table: childMoves,
    via: ['fromChildId', 'toChildId'], refs: { movedByUserId: EDITOR },
    where: ctx => or(anyOf(childMoves.fromChildId, ctx.childIds), anyOf(childMoves.toChildId, ctx.childIds)) ?? null,
  },
  {
    key: 'geplanter-einrichtungswechsel', title: 'Geplanter Wechsel in eine andere Einrichtung', section: 'Stammdaten', table: childPlannedMoves,
    via: ['childId'], refs: { plannedByUserId: EDITOR }, where: childIn(childPlannedMoves.childId),
  },
  INFO_VISIT_AREAS_SHARED[0]!,
  {
    key: 'kontaktpersonen', title: 'Kontaktpersonen (Eltern, Abholberechtigte, Notfallkontakte)', section: 'Kontaktpersonen',
    table: childContacts, via: ['childId'], where: childIn(childContacts.childId), orderBy: [childContacts.childId, childContacts.sortOrder, childContacts.id],
    // A contact ban is noted about a person (and why): never hand it over unchecked. Contacts who are no guardians are other
    // people, and a parent's own details (address, birth date, occupation …) are not for the other parent.
    rowMark: row => (row.contactBan ? 'confidential' : row.isGuardian && !Object.values(contactDetailsOf(row as unknown as ChildContactDetails)).some(Boolean) ? null : 'others'),
  },
  {
    key: 'bankdaten', title: 'Bankdaten (Zahlweg, Konto, Mandat)', section: 'Kontaktpersonen', table: childBankDetails, via: ['childId'],
    refs: { updatedBy: EDITOR }, where: childIn(childBankDetails.childId), orderBy: [childBankDetails.childId],
    // The account of one parent (or somebody else who pays).
    mark: 'others',
  },
  {
    key: 'einwilligungen', title: 'Einwilligungen und Erlaubnisse', section: 'Gesundheit und Einwilligungen', table: childConsentAnswers,
    via: ['childId'], refs: { changedByUserId: EDITOR }, where: childIn(childConsentAnswers.childId),
    orderBy: [childConsentAnswers.childId, childConsentAnswers.questionId],
  },
  {
    key: 'einwilligungen-verlauf', title: 'Einwilligungen und Erlaubnisse: Verlauf (jede Änderung, auch Widerrufe)',
    section: 'Gesundheit und Einwilligungen', table: childConsentChanges, via: ['childId'], refs: { changedByUserId: EDITOR },
    where: childIn(childConsentChanges.childId), orderBy: [childConsentChanges.childId, childConsentChanges.id],
  },
  {
    key: 'ifsg', title: 'Meldungen nach § 34 IfSG (Gesundheit)', section: 'Gesundheit und Einwilligungen', table: childIfsgCases, via: ['childId'],
    refs: { createdByUserId: EDITOR, readmissionAttachmentId: 'das Attest: ein Dokument der Kinderakte (unter „Dokumente“)' },
    where: childIn(childIfsgCases.childId),
    // „Erkrankung in der Wohngemeinschaft“: health data of another member of the household (a sibling, a parent).
    rowMark: row => (row.kind === 'household' ? 'others' : null), freeText: ['readmissionNote'],
  },
  {
    key: 'dokumente', title: 'Dokumente der Kinderakte', section: 'Dokumente', table: childDocuments, via: ['childId'], refs: { uploadedBy: EDITOR },
    where: childIn(childDocuments.childId),
    files: { blob: 'data', mime: row => String(row.mimeType), name: (row, show) => join(date(row.documentDate) || date(row.uploadedAt), show('documentTypeId'), row.title) },
    rowMark: row => (row.confidential ? 'confidential' : null),
  },
  {
    // The letters as printed (content, layout and texts as JSON, the final texts also readable); their PDF copies are among
    // the documents above.
    key: 'betreuungskosten', title: 'Betreuungskosten-Bescheinigungen', section: 'Dokumente', table: careFeeLetters, via: ['childId'],
    refs: { createdBy: EDITOR, documentId: 'die PDF-Kopie (unter „Dokumente der Kinderakte“)' }, where: childIn(careFeeLetters.childId),
    computed: [{ key: '__letterText', label: 'Text des Briefs' }], overviewHidden: ['texts'],
    transform: (row) => { row.__letterText = letterLinesText(row) },
    orderBy: [careFeeLetters.id],
  },
  {
    key: 'pdf-formulare', title: 'Ausgefüllte PDF-Formulare (Beobachtungen)', section: 'Dokumente', table: childFormPdfs, via: ['childId'],
    refs: { parentMeetingId: IN_ROW }, where: childIn(childFormPdfs.childId),
    files: { blob: 'data', mime: MIME_PDF, name: row => join(date(row.formDate), row.title) },
  },
  {
    key: 'pdf-formulare-freigaben', title: 'Freigaben der PDF-Formulare zum Ausfüllen am Tablet', section: 'Dokumente', table: childFormPdfEditors,
    via: ['pdfId'], refs: { employeeId: 'der freigeschaltete Mitarbeiter (Name wird genannt; bei ihm unter „Eigene Bearbeitungen“)' },
    where: ctx => anyOf(childFormPdfEditors.pdfId, formPdfIds(ctx)), mark: 'recipients',
  },
  INFO_VISIT_AREAS_SHARED[1]!,
  {
    key: 'entwicklungsdokumentation', title: 'Entwicklungsdokumentation (erledigt am)', section: 'Entwicklung, Bögen und Gespräche',
    table: childDevelopmentDocs, via: ['childId'], refs: { doneByUserId: EDITOR, doneByEmployeeId: EDITOR_EMPLOYEE },
    where: childIn(childDevelopmentDocs.childId),
  },
  ...formAreas('Entwicklung, Bögen und Gespräche'),
  {
    key: 'elterngespraeche', title: 'Elterngespräche', section: 'Entwicklung, Bögen und Gespräche', table: childParentMeetings, via: ['childId'],
    refs: { createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE }, where: childIn(childParentMeetings.childId),
    // The note of a parent meeting is for Leitung and Träger only.
    rowMark: row => (typeof row.note === 'string' && row.note.trim() ? 'confidential' : null), freeText: ['participants', 'note'],
  },
  {
    key: 'notizen', title: 'Notizen zum Kind', section: 'Entwicklung, Bögen und Gespräche', table: childNotes, via: ['childId'],
    refs: {
      educatorEmployeeId: 'die Erzieherin / der Erzieher der Notiz (Name wird genannt; bei ihr/ihm unter „Eigene Bearbeitungen“)',
      createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE,
    },
    // A note marked „vertraulich“ (only its author, Leitung, Träger and holders of „Vertrauliches öffnen“ read it).
    rowMark: row => (row.confidential ? 'confidential' : null),
    where: childIn(childNotes.childId), freeText: ['text'],
  },
  {
    key: 'anwesenheit', title: 'Anwesenheitstage', section: 'Anwesenheit', table: childAttendanceDays, via: ['childId'],
    where: childIn(childAttendanceDays.childId), orderBy: [childAttendanceDays.date, childAttendanceDays.id], freeText: ['note'],
  },
  {
    key: 'anwesenheit-zeiten', title: 'Kommen und Gehen (Abholung)', section: 'Anwesenheit', table: childAttendanceStays, via: ['dayId'],
    refs: { pickedUpContactId: 'die abholende Kontaktperson (unter „Kontaktpersonen“)' },
    where: ctx => anyOf(childAttendanceStays.dayId, attendanceDayIds(ctx)), freeText: ['pickedUpBy'],
  },
  {
    key: 'anwesenheit-abholung', title: 'Angekündigte Abholpersonen', section: 'Anwesenheit', table: childPickupAnnouncements, via: ['dayId'],
    where: ctx => anyOf(childPickupAnnouncements.dayId, attendanceDayIds(ctx)), mark: 'others',
  },
  {
    key: 'anwesenheit-essen', title: 'Mahlzeiten (von Hand angekreuzt)', section: 'Anwesenheit', table: childAttendanceMeals, via: ['dayId'],
    where: ctx => anyOf(childAttendanceMeals.dayId, attendanceDayIds(ctx)),
  },
  {
    key: 'anwesenheit-bemerkungen', title: 'Bemerkungen der Monatsübersicht', section: 'Anwesenheit', table: childAttendanceMonths, via: ['childId'],
    where: childIn(childAttendanceMonths.childId), orderBy: [childAttendanceMonths.month], freeText: ['remark'],
  },
  {
    key: 'anwesenheit-aenderungen', title: 'Änderungsprotokoll der Anwesenheit', section: 'Anwesenheit', table: childAttendanceChanges,
    via: ['childId'], refs: { changedByUserId: EDITOR, changedByEmployeeId: EDITOR_EMPLOYEE },
    where: childIn(childAttendanceChanges.childId), mark: 'recipients',
  },
  {
    key: 'gruppenbuch-tage', title: 'Gruppenbuch: Tagestexte, in denen der Name vorkommt', section: MENTIONS,
    table: groupDayNotes, via: [], where: ctx => anyOf(groupDayNotes.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others', orderBy: [groupDayNotes.date],
  },
  {
    key: 'gruppenbuch-wochen', title: 'Gruppenbuch: Wochenthemen, in denen der Name vorkommt', section: MENTIONS,
    table: groupWeekNotes, via: [], where: ctx => anyOf(groupWeekNotes.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others', orderBy: [groupWeekNotes.weekStart],
  },
  {
    key: 'gruppenbuch-aenderungen', title: 'Gruppenbuch: Änderungen, in denen der Name vorkommt', section: MENTIONS,
    table: groupBookChanges, via: [], refs: { changedByUserId: EDITOR, changedByEmployeeId: EDITOR_EMPLOYEE },
    where: ctx => anyOf(groupBookChanges.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.before, row.after), mark: 'others', orderBy: [groupBookChanges.changedAt],
  },
  {
    key: 'notizen-einrichtung', title: 'Notizen der Einrichtung, in denen der Name vorkommt', section: MENTIONS,
    table: facilityNotes, via: [], where: ctx => anyOf(facilityNotes.facilityId, personFacilityIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others',
  },
  {
    key: 'teamsitzungen', title: 'Teamsitzungen, in denen der Name vorkommt', section: MENTIONS,
    table: teamMeetings, via: [], refs: { formId: 'das Protokoll (unter „Protokolle der Teamsitzungen“)' },
    where: ctx => anyOf(teamMeetings.id, teamMeetingIds(ctx)), mark: 'others',
  },
  {
    key: 'teamsitzungen-protokolle', title: 'Protokolle der Teamsitzungen', section: MENTIONS,
    table: forms, via: [], where: ctx => anyOf(forms.id, teamMinuteFormIds(ctx)), mark: 'others',
  },
  calendarMentions(MENTIONS),
  ...OTHER_RECORDS,
  accessAbout(ctx => or(
    and(eq(accessLog.subjectKind, 'child'), anyOf(accessLog.subjectId, ctx.childIds)),
    // A Datenauskunft made while the family was only an Infogespräch.
    and(eq(accessLog.subjectKind, 'infoVisit'), anyOf(accessLog.subjectId, infoVisitIds(ctx))),
  ) ?? null),
]

/** A plan entry of a release snapshot as one readable line: „05.10.2026 Frühdienst 07:30–16:00“. */
function snapshotLine(entry: { date?: unknown; label?: unknown; start?: unknown; end?: unknown }): string {
  const time = typeof entry.start === 'number' ? `${clock(entry.start)}–${clock(entry.end)}` : ''
  return join(germanDay(entry.date), typeof entry.label === 'string' ? entry.label : '', time)
}

/** The kind of a plan hint („short_rest|2026-10-05|7“) in German, with the rule of a Mutterschutz/Jugendarbeitsschutz hint. */
function warningText(key: unknown): string {
  if (typeof key !== 'string') return ''
  const [type, , , rule] = key.split('|')
  const label = WARNING_TYPE_LABELS[type ?? ''] ?? type ?? ''
  return rule ? `${label} (${rule})` : label
}

export const EMPLOYEE_AREAS: AreaSpec[] = [
  {
    key: 'stammdaten', title: 'Stammdaten und Personalakte', section: 'Stammdaten', table: employees, via: ['id'], secret: ['pinHash'],
    where: ctx => (ctx.employeeId === null ? null : eq(employees.id, ctx.employeeId)),
  },
  {
    key: 'zugaenge', title: 'Zugänge (Benutzerkonten)', section: 'Stammdaten', table: users, via: ['id', 'employeeId'],
    secret: ['passwordHash', 'totpSecret', 'totpPendingSecret', 'sessionKeepId'],
    where: ctx => or(anyOf(users.id, ctx.userIds), ctx.employeeId === null ? anyOf(users.employeeId, []) : eq(users.employeeId, ctx.employeeId)) ?? null,
  },
  {
    // The Wiederherstellungs-Codes of the second sign-in step: only whether each is set and when it was used, never the code.
    key: 'wiederherstellungs-codes', title: 'Zweiter Anmeldeschritt: Wiederherstellungs-Codes', section: 'Stammdaten',
    table: twoFactorRecoveryCodes, via: ['userId'], secret: ['codeHash'], where: userIn(twoFactorRecoveryCodes.userId),
  },
  {
    key: 'rechte-ausnahmen', title: 'Rechte: Ausnahmen für die Person', section: 'Stammdaten', table: userBundleOverrides, via: ['userId'],
    where: userIn(userBundleOverrides.userId),
  },
  {
    key: 'urlaubsplanung', title: 'Für die Urlaubsplanung zuständig', section: 'Stammdaten', table: leavePlanners, via: ['userId'],
    where: userIn(leavePlanners.userId),
  },
  {
    key: 'kinder', title: 'Eigene Kinder (Kinderkrankentage, Pflegeversicherung)', section: 'Stammdaten', table: employeeChildren,
    via: ['employeeId'], where: employeeIs(employeeChildren.employeeId), mark: 'others',
  },
  {
    key: 'notfallkontakte', title: 'Notfallkontakte', section: 'Stammdaten', table: employeeEmergencyContacts, via: ['employeeId'],
    where: employeeIs(employeeEmergencyContacts.employeeId), mark: 'others', orderBy: [employeeEmergencyContacts.sortOrder, employeeEmergencyContacts.id],
  },
  {
    key: 'notfallkontakte-protokoll', title: 'Änderungen der Notfallkontakte', section: 'Stammdaten', table: employeeEmergencyContactLog,
    via: ['employeeId'], where: employeeIs(employeeEmergencyContactLog.employeeId), mark: 'recipients',
  },
  {
    key: 'notfallkontakte-einwilligung', title: 'Einwilligung: Notfallkontakte am Tablet', section: 'Stammdaten', table: employeeEmergencyConsent,
    via: ['employeeId'], where: employeeIs(employeeEmergencyConsent.employeeId),
  },
  {
    key: 'notfallkontakte-einwilligung-verlauf', title: 'Verlauf dieser Einwilligung', section: 'Stammdaten', table: employeeEmergencyConsentLog,
    via: ['employeeId'], where: employeeIs(employeeEmergencyConsentLog.employeeId),
  },
  {
    key: 'wochenstunden', title: 'Wochenstunden und Arbeitstage', section: 'Vertrag und Lohn', table: employeeHours, via: ['employeeId'],
    where: employeeIs(employeeHours.employeeId), orderBy: [employeeHours.validFrom],
  },
  {
    key: 'lohn', title: 'Lohn und Steuer', section: 'Vertrag und Lohn', table: employeePayroll, via: ['employeeId'],
    where: employeeIs(employeePayroll.employeeId),
  },
  {
    key: 'elternzeit', title: 'Elternzeit', section: 'Vertrag und Lohn', table: parentalLeaves, via: ['employeeId'],
    refs: { childId: 'das eigene Kind (unter „Eigene Kinder“)' }, where: employeeIs(parentalLeaves.employeeId),
  },
  {
    key: 'elternzeit-geburten', title: 'Mutterschutz nach der Geburt (von Hand eingetragen)', section: 'Vertrag und Lohn', table: parentalLeaveBirths,
    via: ['employeeId'], where: employeeIs(parentalLeaveBirths.employeeId),
  },
  {
    key: 'dienstplan', title: 'Dienstplan-Einträge (Dienste, Urlaub, Krank …)', section: 'Dienstplan, Zeiten und Urlaub', table: entries,
    via: ['employeeId'], refs: { updatedBy: EDITOR, employeeChildId: 'das eigene Kind bei „Kind krank“ (unter „Eigene Kinder“)' },
    where: employeeIs(entries.employeeId), orderBy: [entries.date, entries.id],
  },
  {
    key: 'dienstplan-freigaben', title: 'Freigegebene Dienstpläne (Stand bei der Freigabe, nur die eigene Spalte)', section: 'Dienstplan, Zeiten und Urlaub',
    table: releaseSnapshots, via: ['id'],
    where: ctx => (ctx.employeeId === null ? null : anyOf(releaseSnapshots.id, [...snapshotParts(ctx).keys()])),
    // Only the person's column and cells of the stored plan; the other people's stay out.
    transform: (row, ctx) => {
      const part = snapshotParts(ctx).get(row.id as number) ?? { employees: [], entries: [] }
      row.data = JSON.stringify(part)
      row.__shifts = part.entries.map(entry => snapshotLine(entry as unknown as Record<string, unknown>)).join('\n')
    },
    computed: [{ key: '__shifts', label: 'Dienste der Person in diesem Plan' }], overviewHidden: ['data'],
    orderBy: [releaseSnapshots.year, releaseSnapshots.month, releaseSnapshots.id],
  },
  {
    key: 'aushelfen', title: 'Aushelfen in anderen Einrichtungen', section: 'Dienstplan, Zeiten und Urlaub', table: helpOuts, via: ['employeeId'],
    where: employeeIs(helpOuts.employeeId), orderBy: [helpOuts.year, helpOuts.month],
  },
  {
    key: 'dienstplan-aenderungen', title: 'Änderungsprotokoll des Dienstplans', section: 'Dienstplan, Zeiten und Urlaub', table: changeLog,
    via: ['employeeId'], refs: { changedBy: EDITOR }, where: employeeIs(changeLog.employeeId), mark: 'recipients',
    orderBy: [changeLog.changedAt, changeLog.id],
  },
  {
    key: 'wochenvorlagen', title: 'Dienste in Wochen- und Tagesvorlagen', section: 'Dienstplan, Zeiten und Urlaub', table: weekTemplateEntries,
    via: ['employeeId'], where: employeeIs(weekTemplateEntries.employeeId),
  },
  {
    key: 'benachrichtigungen', title: 'Benachrichtigungen über geänderte Dienste', section: 'Dienstplan, Zeiten und Urlaub', table: notifications,
    via: ['employeeId'], where: employeeIs(notifications.employeeId),
  },
  {
    key: 'warnungen-ausgeblendet', title: 'Ausgeblendete Hinweise im Dienstplan („Immer ausblenden“)', section: 'Dienstplan, Zeiten und Urlaub',
    table: warningRules, via: ['employeeId'], refs: { createdBy: EDITOR }, where: employeeIs(warningRules.employeeId),
  },
  {
    key: 'warnungen-kenntnis', title: 'Hinweise im Dienstplan zur Person, die zur Kenntnis genommen wurden', section: 'Dienstplan, Zeiten und Urlaub',
    table: warningAcks, via: ['id'],
    // The same selection the deletion of the person uses (the key names the person: `<type>|<date>|<employeeId>`).
    where: ctx => (ctx.employeeId === null ? null : anyOf(warningAcks.id, warningAckIds(ctx.db, ctx.employeeId))),
    transform: (row) => { row.__warning = warningText(row.key) },
    computed: [{ key: '__warning', label: 'Hinweis' }], overviewHidden: ['key', 'signature'], mark: 'recipients', orderBy: [warningAcks.date, warningAcks.id],
  },
  {
    key: 'rueckgaengig', title: 'Rückgängig-Schritte im Dienstplan (werden nach kurzer Zeit gelöscht)', section: 'Dienstplan, Zeiten und Urlaub',
    table: planUndoSteps, via: ['userId'], secret: ['origin'],
    // The person's own steps, and every other account's step that holds the person's plan rows (as their deletion does).
    where: ctx => (ctx.userIds.length === 0 && ctx.employeeId === null ? null
      : or(anyOf(planUndoSteps.userId, ctx.userIds), ctx.employeeId === null ? undefined : undoStepsNaming(ctx.employeeId)) ?? null),
    mark: 'others',
  },
  {
    key: 'zeiterfassung', title: 'Zeiterfassung (Kommen und Gehen)', section: 'Dienstplan, Zeiten und Urlaub', table: timeRecords,
    via: ['employeeId'], refs: { editedBy: EDITOR }, where: employeeIs(timeRecords.employeeId), orderBy: [timeRecords.date, timeRecords.start, timeRecords.id],
  },
  {
    key: 'zeiterfassung-offline', title: 'Am Tablet offline gestempelt', section: 'Dienstplan, Zeiten und Urlaub', table: offlineStamps,
    via: ['employeeId'], refs: { recordId: IN_ROW, checkedBy: EDITOR }, where: employeeIs(offlineStamps.employeeId),
  },
  {
    key: 'zeiterfassung-korrekturen', title: 'Korrekturen der Zeiterfassung', section: 'Dienstplan, Zeiten und Urlaub', table: timeRecordChanges,
    via: ['employeeId'], refs: { actorId: EDITOR }, where: employeeIs(timeRecordChanges.employeeId), mark: 'recipients',
  },
  {
    key: 'zeiterfassung-tageswerte', title: 'Zeiterfassung: Tageswerte gelöschter Stempelzeiten', section: 'Dienstplan, Zeiten und Urlaub',
    table: timeDayCredits, via: ['employeeId'], where: employeeIs(timeDayCredits.employeeId), orderBy: [timeDayCredits.date],
  },
  {
    key: 'zeiterfassung-notizen', title: 'Notizen der Leitung zur Zeiterfassung', section: 'Dienstplan, Zeiten und Urlaub', table: timeDayNotes,
    via: ['employeeId'], where: employeeIs(timeDayNotes.employeeId), orderBy: [timeDayNotes.date],
  },
  {
    key: 'im-dienst-erkrankt', title: 'Im Dienst erkrankt', section: 'Dienstplan, Zeiten und Urlaub', table: earlySickLeaves, via: ['employeeId'],
    refs: { createdBy: EDITOR }, where: employeeIs(earlySickLeaves.employeeId),
  },
  {
    key: 'laengere-abwesenheit', title: 'Längere Abwesenheit', section: 'Dienstplan, Zeiten und Urlaub', table: longAbsences, via: ['employeeId'],
    where: employeeIs(longAbsences.employeeId),
  },
  {
    key: 'stundenkonto', title: 'Stundenkonto-Buchungen', section: 'Dienstplan, Zeiten und Urlaub', table: balanceAdjustments, via: ['employeeId'],
    where: employeeIs(balanceAdjustments.employeeId), orderBy: [balanceAdjustments.date, balanceAdjustments.id],
  },
  {
    key: 'urlaubsanspruch', title: 'Urlaubsanspruch', section: 'Dienstplan, Zeiten und Urlaub', table: leaveEntitlements, via: ['employeeId'],
    where: employeeIs(leaveEntitlements.employeeId), orderBy: [leaveEntitlements.year],
  },
  {
    key: 'urlaub-zusatztage', title: 'Zusätzliche Urlaubstage', section: 'Dienstplan, Zeiten und Urlaub', table: leaveExtraDays, via: ['employeeId'],
    where: employeeIs(leaveExtraDays.employeeId),
  },
  {
    // „Urlaubstag zurückgeben“ / „Zur Kenntnis genommen“ of days stamped on Urlaub (server/services/vacationStamps.ts).
    key: 'urlaub-gestempelt', title: 'Urlaubstage mit Stempelzeiten (zurückgegeben oder zur Kenntnis genommen)',
    section: 'Dienstplan, Zeiten und Urlaub', table: vacationStampDays, via: ['employeeId'], refs: { userId: EDITOR },
    where: employeeIs(vacationStampDays.employeeId), orderBy: [vacationStampDays.date],
  },
  {
    key: 'urlaubsantraege', title: 'Urlaubsanträge', section: 'Dienstplan, Zeiten und Urlaub', table: leaveRequests, via: ['employeeId'],
    refs: { createdBy: EDITOR, decidedBy: EDITOR }, where: employeeIs(leaveRequests.employeeId),
  },
  {
    key: 'resturlaub-hinweise', title: 'Hinweise auf verfallenden Resturlaub (gelesen)', section: 'Dienstplan, Zeiten und Urlaub',
    table: leaveForfeitReceipts, via: ['employeeId'], refs: { readBy: 'das Konto, das „Gelesen“ geklickt hat (das eigene)' },
    where: employeeIs(leaveForfeitReceipts.employeeId),
  },
  {
    key: 'termine', title: 'Termine für die Person', section: 'Termine, Fortbildungen und Nachweise', table: calendarEventEmployees,
    via: ['employeeId'], where: employeeIs(calendarEventEmployees.employeeId),
  },
  {
    key: 'fortbildungstage', title: 'Fortbildungstage aus Terminen', section: 'Termine, Fortbildungen und Nachweise', table: eventTrainingDays,
    via: ['employeeId'], where: employeeIs(eventTrainingDays.employeeId), orderBy: [eventTrainingDays.date],
  },
  {
    key: 'fortbildungen', title: 'Fortbildungen', section: 'Termine, Fortbildungen und Nachweise', table: employeeTrainings, via: ['employeeId'],
    where: employeeIs(employeeTrainings.employeeId),
  },
  {
    key: 'pflichttermine', title: 'Pflichttermine und Nachweise', section: 'Termine, Fortbildungen und Nachweise', table: employeeRequirements,
    via: ['employeeId'], where: employeeIs(employeeRequirements.employeeId),
  },
  {
    key: 'einsicht', title: 'Einsicht in Pflichtdokumente (z. B. Führungszeugnis)', section: 'Termine, Fortbildungen und Nachweise',
    table: requiredInspections, via: ['employeeId'], refs: { recordedBy: EDITOR }, where: employeeIs(requiredInspections.employeeId),
  },
  {
    key: 'einsicht-protokoll', title: 'Protokoll der Einsicht-Vermerke', section: 'Termine, Fortbildungen und Nachweise', table: requiredInspectionLog,
    via: ['employeeId'], where: employeeIs(requiredInspectionLog.employeeId), mark: 'recipients',
  },
  {
    key: 'wissen-gelesen', title: '„Gelesen und verstanden“ (Wissen)', section: 'Termine, Fortbildungen und Nachweise', table: knowledgeConfirmations,
    via: ['employeeId'], where: employeeIs(knowledgeConfirmations.employeeId),
  },
  {
    key: 'dokumente', title: 'Dokumente der Personalakte', section: 'Personalakte: Dokumente und Unterschriften', table: employeeDocuments,
    via: ['employeeId'], refs: { uploadedBy: EDITOR }, where: employeeIs(employeeDocuments.employeeId),
    files: { blob: 'data', mime: row => String(row.mimeType), name: (row, show) => join(date(row.documentDate) || date(row.uploadedAt), show('folder'), row.title) },
  },
  {
    key: 'unterschriften', title: 'Zum Unterschreiben gesendet', section: 'Personalakte: Dokumente und Unterschriften', table: signRequests,
    via: ['sourceEmployeeId'], refs: { createdBy: EDITOR, sourceDocumentId: 'das Dokument der Personalakte (unter „Dokumente“)' },
    where: (ctx) => {
      if (ctx.employeeId === null) return null
      const received = ctx.db.select({ id: signRequestRecipients.requestId }).from(signRequestRecipients)
        .where(eq(signRequestRecipients.employeeId, ctx.employeeId)).all().map(row => row.id)
      return or(eq(signRequests.sourceEmployeeId, ctx.employeeId), anyOf(signRequests.id, received)) ?? null
    },
    files: { blob: 'fileData', mime: MIME_PDF, name: row => join(date(row.createdAt), 'Zum Unterschreiben', row.title) },
  },
  {
    key: 'unterschriften-empfang', title: 'Unterschreiben: eigene Antworten', section: 'Personalakte: Dokumente und Unterschriften',
    table: signRequestRecipients, via: ['employeeId'],
    refs: { requestId: 'die Anfrage (unter „Zum Unterschreiben gesendet“)', signedDocumentId: 'die unterschriebene Kopie (unter „Dokumente“)' },
    where: employeeIs(signRequestRecipients.employeeId),
  },
  {
    key: 'einarbeitung', title: 'Einarbeitungs-Checklisten', section: 'Personalakte: Dokumente und Unterschriften', table: onboardingChecklists,
    via: ['employeeId'], refs: { startedBy: EDITOR, mentorEmployeeId: 'die Ansprechperson (Name wird genannt)', documentId: 'das PDF der fertigen Checkliste (unter „Dokumente“)' },
    where: employeeIs(onboardingChecklists.employeeId),
  },
  {
    key: 'einarbeitung-schritte', title: 'Einarbeitung: Schritte', section: 'Personalakte: Dokumente und Unterschriften', table: onboardingSteps,
    via: ['checklistId'], refs: { explainerEmployeeId: 'wer den Schritt erklärt hat (Name wird genannt)' },
    where: ctx => anyOf(onboardingSteps.checklistId, onboardingChecklistIds(ctx)),
  },
  {
    // Both signatures of the own steps, and the own signatures at steps of colleagues.
    key: 'einarbeitung-unterschriften', title: 'Einarbeitung: Unterschriften', section: 'Personalakte: Dokumente und Unterschriften',
    table: onboardingSignatures, via: ['stepId', 'employeeId'],
    where: ctx => (ctx.employeeId === null ? null : or(anyOf(onboardingSignatures.stepId, onboardingStepIds(ctx)), eq(onboardingSignatures.employeeId, ctx.employeeId))!),
    rowMark: (row, ctx) => (row.employeeId === ctx.employeeId ? null : 'others'),
    files: { blob: 'image', mime: () => 'image/png', name: row => join(date(row.signedAt), 'Unterschrift Einarbeitung', row.name) },
  },
  {
    key: 'einarbeitung-verlauf', title: 'Einarbeitung: Verlauf', section: 'Personalakte: Dokumente und Unterschriften', table: onboardingLog,
    via: ['checklistId'], where: ctx => anyOf(onboardingLog.checklistId, onboardingChecklistIds(ctx)), mark: 'recipients',
  },
  {
    // Only the person's part of a colleague's checklist: which step, for whom.
    key: 'einarbeitung-erklaert', title: 'Einarbeitung: Kolleginnen und Kollegen erklärt', section: 'Personalakte: Dokumente und Unterschriften',
    table: onboardingSteps, via: ['id', 'explainerEmployeeId'], mark: 'others', computed: [{ key: 'person', label: 'neue Person' }],
    where: ctx => (ctx.employeeId === null ? null : or(eq(onboardingSteps.explainerEmployeeId, ctx.employeeId), anyOf(onboardingSteps.id, onboardingExplainedIds(ctx)))!),
    transform: (row, ctx) => {
      Object.assign(row, { hint: '', declinedByName: null, skippedAt: null, skipReason: null, skippedByName: null })
      row.person = ctx.db.select({ name: employees.name }).from(onboardingChecklists).innerJoin(employees, eq(employees.id, onboardingChecklists.employeeId))
        .where(eq(onboardingChecklists.id, row.checklistId as number)).get()?.name ?? ''
    },
  },
  {
    key: 'gespraeche', title: 'Mitarbeitergespräche', section: 'Gespräche, Unfälle und Gesundheit', table: staffTalks, via: ['employeeId'],
    refs: { createdBy: EDITOR }, where: employeeIs(staffTalks.employeeId),
  },
  {
    key: 'gespraeche-boegen', title: 'Bögen der Mitarbeitergespräche', section: 'Gespräche, Unfälle und Gesundheit', table: staffTalkForms,
    via: ['talkId'], refs: { formId: 'der Bogen (unter „Bögen“)' }, where: ctx => anyOf(staffTalkForms.talkId, talkIds(ctx)),
  },
  ...formAreas('Gespräche, Unfälle und Gesundheit'),
  {
    key: 'bem', title: 'Betriebliches Eingliederungsmanagement (BEM)', section: 'Gespräche, Unfälle und Gesundheit', table: bemProcesses,
    via: ['employeeId'], where: employeeIs(bemProcesses.employeeId),
  },
  {
    key: 'bem-schritte', title: 'BEM: Gespräche, Maßnahmen und Notizen', section: 'Gespräche, Unfälle und Gesundheit', table: bemSteps, via: ['processId'],
    where: ctx => (ctx.employeeId === null ? null : inArray(bemSteps.processId,
      ctx.db.select({ id: bemProcesses.id }).from(bemProcesses).where(eq(bemProcesses.employeeId, ctx.employeeId)))),
  },
  {
    key: 'mutterschutz', title: 'Mutterschutz', section: 'Gespräche, Unfälle und Gesundheit', table: maternityCases, via: ['employeeId'],
    where: employeeIs(maternityCases.employeeId),
  },
  ...APPLICATION_AREAS,
  {
    key: 'teamsitzungen-teilnahme', title: 'Teilnahme an Teamsitzungen (Protokoll gelesen)', section: 'Teamsitzungen und Erwähnungen',
    table: teamMeetingParticipants, via: ['employeeId'], refs: { meetingId: 'die Teamsitzung (unter „Teamsitzungen“)' },
    where: employeeIs(teamMeetingParticipants.employeeId),
  },
  {
    key: 'teamsitzungen', title: 'Teamsitzungen (Teilnahme oder Name genannt)', section: 'Teamsitzungen und Erwähnungen', table: teamMeetings,
    via: [], refs: { formId: 'das Protokoll (unter „Protokolle der Teamsitzungen“)' },
    where: ctx => anyOf(teamMeetings.id, teamMeetingIds(ctx)), mark: 'others',
  },
  {
    key: 'teamsitzungen-protokolle', title: 'Protokolle der Teamsitzungen', section: 'Teamsitzungen und Erwähnungen', table: forms, via: [],
    where: ctx => anyOf(forms.id, teamMinuteFormIds(ctx)), mark: 'others',
  },
  {
    key: 'plan-infos', title: 'Infozeilen des Dienstplans, in denen der Name vorkommt', section: 'Teamsitzungen und Erwähnungen', table: dayNotes,
    via: [], where: ctx => anyOf(dayNotes.facilityId, personFacilityIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.info1, row.info2), mark: 'others', orderBy: [dayNotes.date],
  },
  {
    key: 'plan-infos-aenderungen', title: 'Änderungen der Infozeilen, in denen der Name vorkommt', section: 'Teamsitzungen und Erwähnungen',
    table: changeLog, via: [], where: ctx => (ctx.namePattern ? and(anyOf(changeLog.facilityId, personFacilityIds(ctx)), isNull(changeLog.employeeId)) ?? null : null),
    filter: (row, ctx) => mentions(ctx, row.before, row.after), mark: 'others', orderBy: [changeLog.changedAt, changeLog.id],
  },
  calendarMentions('Teamsitzungen und Erwähnungen'),
  {
    key: 'kasse-protokoll', title: 'Kassenbuch: eigene Buchungen und Abschlüsse (Protokoll)', section: 'Teamsitzungen und Erwähnungen',
    table: cashLog, via: [],
    // The cash book names its actor by the user name (cashLog.ts).
    where: ctx => (usernames(ctx).length ? inArray(cashLog.actor, usernames(ctx)) : null),
    mark: 'others', orderBy: [cashLog.at, cashLog.id],
  },
  accessAbout(ctx => or(
    ctx.employeeId === null ? anyOf(accessLog.subjectId, []) : and(eq(accessLog.subjectKind, 'employee'), eq(accessLog.subjectId, ctx.employeeId)),
    and(eq(accessLog.subjectKind, 'user'), anyOf(accessLog.subjectId, ctx.userIds)),
    and(eq(accessLog.subjectKind, 'applicant'), anyOf(accessLog.subjectId, applicantIds(ctx))),
  ) ?? null),
  {
    key: 'zugriffe-eigene', title: 'Zugriffsprotokoll: eigene Zugriffe und Anmeldungen', section: 'Zugriffe und Empfänger', table: accessLog,
    via: ['actorUserId'],
    where: ctx => or(
      anyOf(accessLog.actorUserId, ctx.userIds),
      // At the tablet without an account the person is named, not linked.
      ctx.employeeId === null ? sql`0` : and(isNull(accessLog.actorUserId), eq(accessLog.device, 'tablet'), eq(accessLog.actorName, ctx.personName)),
    ) ?? null,
    mark: 'others', orderBy: [accessLog.at, accessLog.id],
  },
]

/** An applicant (Bewerbung, Hospitation, Praktikum) who was never hired: the application, its forms and its log. */
export const APPLICANT_AREAS: AreaSpec[] = [
  ...APPLICATION_AREAS,
  ...formAreas('Bewerbung'),
  accessAbout(ctx => and(eq(accessLog.subjectKind, 'applicant'), anyOf(accessLog.subjectId, applicantIds(ctx))) ?? null),
]

/** A family of an Infogespräch that never became a child record: the visit, its documents and forms, the log. */
export const INFO_VISIT_AREAS: AreaSpec[] = [
  ...INFO_VISIT_AREAS_SHARED,
  ...formAreas('Infogespräch'),
  accessAbout(ctx => and(eq(accessLog.subjectKind, 'infoVisit'), anyOf(accessLog.subjectId, infoVisitIds(ctx))) ?? null),
]

export const AREAS_BY_KIND: Record<ExportKind, AreaSpec[]> = {
  child: CHILD_AREAS, employee: EMPLOYEE_AREAS, applicant: APPLICANT_AREAS, infoVisit: INFO_VISIT_AREAS,
}

/**
 * Whose record a row of „Eigene Bearbeitungen“ is about, named under „betrifft“:
 * - a list of column keys, the first that is set wins: a foreign key (its row's name), or `'self'` (the row itself:
 *   a child, an Infogespräch, an application, a template …);
 * - a column holding the employee inside a text key (the plan hints: `<type>|<date>|<employeeId>`);
 * - null: the row names no one's record (a released month, a setting).
 */
export type ActorAbout = readonly string[] | { key: string; employeeOf: (value: unknown) => number | null } | null

/** A plan hint names its employee in its key (`short_rest|2026-10-05|7`, `maternity|2026-10-05|7|rule`), not every type does. */
const WARNING_ACK_ABOUT: ActorAbout = {
  key: 'key',
  // Only for types that name an employee (warningList.ts): a coverage rule or a group may carry the same number.
  employeeOf: value => (typeof value === 'string' ? ackKeyEmployeeId(value) : null),
}

/** A Bogen or an accident report: the child's, the employee's, the Infogespräch's or the application's, else its title. */
const FORM_ABOUT: ActorAbout = ['childId', 'employeeId', 'infoVisitId', 'applicantVisitId', 'self']

export interface ActorColumn {
  table: SQLiteTable
  /** The JS key of the column. */
  column: string
  /** Whose id the column holds. */
  target: 'user' | 'employee'
  /** What the rows are, in a few words („Dokument in Personalakte hochgeladen“). */
  what: string
  /** Whose record it is (tests/services/dataExport.test.ts checks the keys). */
  about: ActorAbout
}

/**
 * „Eigene Bearbeitungen“: columns that name an account or an employee as the one who did something to the data of
 * other people (uploaded, changed, released, confirmed …). The Auskunft lists every such row with when, what and whose
 * record (the person's own actions are their personal data, Art. 15), marked as data of others – not the other people's
 * records themselves.
 */
export const ACTOR_COLUMNS: ActorColumn[] = [
  { table: entries, column: 'updatedBy', target: 'user', what: 'Dienstplan-Eintrag zuletzt geändert', about: ['employeeId'] },
  { table: monthPlans, column: 'releasedBy', target: 'user', what: 'Dienstplan freigegeben (aktueller Stand)', about: null },
  { table: releaseSnapshots, column: 'releasedBy', target: 'user', what: 'Dienstplan freigegeben', about: null },
  { table: changeLog, column: 'changedBy', target: 'user', what: 'Dienstplan geändert', about: ['employeeId'] },
  { table: timeRecords, column: 'editedBy', target: 'user', what: 'Zeiterfassung bearbeitet', about: ['employeeId'] },
  { table: offlineStamps, column: 'checkedBy', target: 'user', what: 'Offline-Stempel geprüft', about: ['employeeId'] },
  { table: timeRecordChanges, column: 'actorId', target: 'user', what: 'Zeiterfassung korrigiert', about: ['employeeId'] },
  { table: leaveRequests, column: 'createdBy', target: 'user', what: 'Urlaubsantrag angelegt', about: ['employeeId'] },
  { table: leaveRequests, column: 'decidedBy', target: 'user', what: 'Urlaubsantrag entschieden', about: ['employeeId'] },
  { table: leaveForfeitReceipts, column: 'readBy', target: 'user', what: 'Resturlaub-Hinweis als gelesen bestätigt', about: ['employeeId'] },
  { table: requiredInspections, column: 'recordedBy', target: 'user', what: 'Einsicht in Pflichtdokument vermerkt', about: ['employeeId'] },
  { table: employeeDocuments, column: 'uploadedBy', target: 'user', what: 'Dokument in Personalakte hochgeladen', about: ['employeeId'] },
  { table: earlySickLeaves, column: 'createdBy', target: 'user', what: '„Im Dienst erkrankt“ eingetragen', about: ['employeeId'] },
  { table: children, column: 'masterUpdatedBy', target: 'user', what: 'Stammdaten einer Kinderakte geändert', about: ['self'] },
  { table: children, column: 'familyUpdatedBy', target: 'user', what: 'Familie in einer Kinderakte geändert', about: ['self'] },
  { table: children, column: 'contactsUpdatedBy', target: 'user', what: 'Kontaktpersonen einer Kinderakte geändert', about: ['self'] },
  { table: children, column: 'healthUpdatedBy', target: 'user', what: 'Gesundheitsangaben einer Kinderakte geändert', about: ['self'] },
  { table: children, column: 'consentsUpdatedBy', target: 'user', what: 'Einwilligungen einer Kinderakte geändert', about: ['self'] },
  { table: childBankDetails, column: 'updatedBy', target: 'user', what: 'Bankdaten einer Kinderakte geändert', about: ['childId'] },
  { table: childConsentAnswers, column: 'changedByUserId', target: 'user', what: 'Antwort einer Einwilligung gesetzt', about: ['childId'] },
  { table: childConsentChanges, column: 'changedByUserId', target: 'user', what: 'Einwilligung geändert (Verlauf)', about: ['childId'] },
  { table: children, column: 'keyEducatorId', target: 'employee', what: 'Bezugserzieher/in eines Kindes', about: ['self'] },
  { table: childGroupChanges, column: 'createdBy', target: 'user', what: 'Gruppenwechsel eines Kindes eingetragen', about: ['childId'] },
  { table: childDocuments, column: 'uploadedBy', target: 'user', what: 'Dokument in Kinderakte hochgeladen', about: ['childId'] },
  { table: careFeeLetters, column: 'createdBy', target: 'user', what: 'Betreuungskosten-Bescheinigung gedruckt', about: ['childId'] },
  { table: letterSettings, column: 'updatedBy', target: 'user', what: 'Einstellungen „Briefe“ geändert', about: null },
  { table: childDevelopmentDocs, column: 'doneByUserId', target: 'user', what: 'Entwicklungsdokumentation erledigt (Konto)', about: ['childId'] },
  { table: childDevelopmentDocs, column: 'doneByEmployeeId', target: 'employee', what: 'Entwicklungsdokumentation erledigt', about: ['childId'] },
  { table: childIfsgCases, column: 'createdByUserId', target: 'user', what: 'Meldung nach § 34 IfSG eingetragen', about: ['childId'] },
  { table: ifsgDocuments, column: 'uploadedBy', target: 'user', what: 'Unterlage des Gesundheitsamts hochgeladen', about: ['self'] },
  { table: childParentMeetings, column: 'createdByUserId', target: 'user', what: 'Elterngespräch eingetragen (Konto)', about: ['childId'] },
  { table: childParentMeetings, column: 'createdByEmployeeId', target: 'employee', what: 'Elterngespräch eingetragen', about: ['childId'] },
  { table: childNotes, column: 'createdByUserId', target: 'user', what: 'Notiz zu einem Kind geschrieben (Konto)', about: ['childId'] },
  { table: childNotes, column: 'createdByEmployeeId', target: 'employee', what: 'Notiz zu einem Kind geschrieben', about: ['childId'] },
  { table: childNotes, column: 'educatorEmployeeId', target: 'employee', what: 'als Erzieher/in in einer Notiz genannt', about: ['childId'] },
  { table: childAttendanceChanges, column: 'changedByUserId', target: 'user', what: 'Anwesenheit eines Kindes geändert (Konto)', about: ['childId'] },
  { table: childAttendanceChanges, column: 'changedByEmployeeId', target: 'employee', what: 'Anwesenheit eines Kindes geändert', about: ['childId'] },
  { table: childMoves, column: 'movedByUserId', target: 'user', what: 'Kind in andere Einrichtung verschoben', about: ['fromChildId'] },
  { table: childPlannedMoves, column: 'plannedByUserId', target: 'user', what: 'Verschieben eines Kindes geplant', about: ['childId'] },
  { table: groupBookChanges, column: 'changedByUserId', target: 'user', what: 'Gruppenbuch geändert (Konto)', about: ['groupId'] },
  { table: groupBookChanges, column: 'changedByEmployeeId', target: 'employee', what: 'Gruppenbuch geändert', about: ['groupId'] },
  { table: printTemplates, column: 'uploadedBy', target: 'user', what: 'Vorlage hochgeladen', about: ['self'] },
  { table: staffingOverrides, column: 'updatedBy', target: 'user', what: 'Personalschlüssel-Wert geändert', about: null },
  { table: warningAcks, column: 'acknowledgedBy', target: 'user', what: 'Hinweis im Dienstplan zur Kenntnis genommen', about: WARNING_ACK_ABOUT },
  { table: warningRules, column: 'createdBy', target: 'user', what: 'Hinweis im Dienstplan ausgeblendet', about: ['employeeId'] },
  { table: setupHidden, column: 'hiddenBy', target: 'user', what: '„Was noch fehlt“: Punkt ausgeblendet', about: null },
  { table: cashEntries, column: 'createdBy', target: 'user', what: 'Kassenbuchung angelegt', about: ['boxId'] },
  { table: forms, column: 'createdByUserId', target: 'user', what: 'Unfallanzeige ausgefüllt (Konto)', about: FORM_ABOUT },
  { table: forms, column: 'createdByEmployeeId', target: 'employee', what: 'Unfallanzeige ausgefüllt', about: FORM_ABOUT },
  { table: formAttachments, column: 'uploadedByUserId', target: 'user', what: 'Anhang an Unfallanzeige hochgeladen (Konto)', about: ['formId'] },
  { table: formAttachments, column: 'uploadedByEmployeeId', target: 'employee', what: 'Anhang an Unfallanzeige hochgeladen', about: ['formId'] },
  { table: formReads, column: 'userId', target: 'user', what: 'Bogen geöffnet (Konto)', about: ['formId'] },
  { table: formReads, column: 'employeeId', target: 'employee', what: 'Bogen geöffnet (Tablet)', about: ['formId'] },
  { table: formEditors, column: 'employeeId', target: 'employee', what: 'zum Ausfüllen eines Bogens freigeschaltet', about: ['formId'] },
  { table: childFormPdfEditors, column: 'employeeId', target: 'employee', what: 'zum Ausfüllen eines PDF-Formulars freigeschaltet', about: ['pdfId'] },
  { table: staffTalks, column: 'createdBy', target: 'user', what: 'Mitarbeitergespräch angelegt', about: ['employeeId'] },
  { table: contacts, column: 'updatedBy', target: 'user', what: 'Adressbuch-Kontakt geändert', about: ['self'] },
  { table: knowledgeEntries, column: 'createdBy', target: 'user', what: 'Wissen-Eintrag angelegt', about: ['self'] },
  { table: knowledgeEntries, column: 'updatedBy', target: 'user', what: 'Wissen-Eintrag geändert', about: ['self'] },
  { table: schoolDistrictLists, column: 'createdBy', target: 'user', what: 'Schulbezirksliste angelegt', about: ['self'] },
  { table: schoolDistrictLists, column: 'updatedBy', target: 'user', what: 'Schulbezirksliste geändert', about: ['self'] },
  { table: onboardingChecklists, column: 'mentorEmployeeId', target: 'employee', what: 'Ansprechperson / Pat*in bei einer Einarbeitung', about: ['employeeId'] },
  { table: onboardingChecklists, column: 'startedBy', target: 'user', what: 'Einarbeitungs-Checkliste gestartet', about: ['employeeId'] },
  { table: signRequests, column: 'createdBy', target: 'user', what: 'Dokument zum Unterschreiben gesendet', about: ['sourceEmployeeId', 'self'] },
  { table: infoVisits, column: 'createdBy', target: 'user', what: 'Infogespräch angelegt', about: ['self'] },
  { table: infoVisits, column: 'updatedBy', target: 'user', what: 'Infogespräch geändert', about: ['self'] },
  { table: infoVisits, column: 'guidedByEmployeeId', target: 'employee', what: 'Infogespräch geführt', about: ['self'] },
  { table: applicantVisits, column: 'createdBy', target: 'user', what: 'Bewerbung angelegt', about: ['self'] },
  { table: applicantVisits, column: 'updatedBy', target: 'user', what: 'Bewerbung geändert', about: ['self'] },
  { table: applicantVisits, column: 'mentorEmployeeId', target: 'employee', what: 'Mentor/in bei einer Bewerbung oder einem Praktikum', about: ['self'] },
  { table: visitDocuments, column: 'uploadedBy', target: 'user', what: 'Unterlage eines Infogesprächs oder einer Bewerbung hochgeladen', about: ['infoVisitId', 'applicantVisitId'] },
  { table: terminalUnlocks, column: 'employeeId', target: 'employee', what: 'Tablet mit PIN aufgeschlossen (Kinderakten, gerade offen)', about: null },
  { table: signUnlocks, column: 'employeeId', target: 'employee', what: 'Tablet zum Unterschreiben aufgeschlossen (gerade offen)', about: null },
  // Hygieneplan: a task ticked as done at the tablet (the task's text as it was is in the row).
  { table: hygieneTicks, column: 'employeeId', target: 'employee', what: 'Hygieneplan: Aufgabe als erledigt abgehakt', about: null },
  // … ticked after the fact in the office („Nachtragen“) by the account …
  { table: hygieneTicks, column: 'enteredByUserId', target: 'user', what: 'Hygieneplan: Häkchen nachgetragen', about: null },
  // … and taken back (the row stays as a trace): at the tablet by the person, in the office by the account.
  { table: hygieneTicks, column: 'removedByEmployeeId', target: 'employee', what: 'Hygieneplan: Häkchen zurückgenommen', about: null },
  { table: hygieneTicks, column: 'removedByUserId', target: 'user', what: 'Hygieneplan: Häkchen zurückgenommen', about: null },
  { table: hygieneSessions, column: 'employeeId', target: 'employee', what: 'Hygieneplan am Tablet geöffnet (gerade offen)', about: null },
]

/**
 * Columns pointing at a person that the Auskunft leaves out, with the reason in plain German (shown under „Was die
 * Auskunft nicht enthält“ for the kinds it concerns).
 */
export const EXCLUDED_COLUMNS: { table: SQLiteTable; column: string; reason: string; kinds: ExportKind[] }[] = [
  {
    table: terminalUnlocks, column: 'terminalUserId', kinds: [],
    reason: 'das Konto des Stempel-Tablets (kein Mensch); das Aufschließen selbst steht unter „Eigene Bearbeitungen“',
  },
  {
    table: signUnlocks, column: 'terminalUserId', kinds: [],
    reason: 'das Konto des Stempel-Tablets (kein Mensch); das Aufschließen selbst steht unter „Eigene Bearbeitungen“',
  },
  {
    table: hygieneSessions, column: 'terminalUserId', kinds: [],
    reason: 'das Konto des Stempel-Tablets (kein Mensch); das Öffnen des Hygieneplans steht unter „Eigene Bearbeitungen“',
  },
  {
    table: staffLists, column: 'employeeIds', kinds: ['employee'],
    reason: 'gespeicherte Mitarbeiter-Listen: Sie enthalten nur die Auswahl der Personen; ihre Angaben stehen in dieser Auskunft',
  },
  {
    table: contactTargets, column: 'contactId', kinds: [],
    reason: 'das Adressbuch der Einrichtung (Schulen, Ämter), nicht die Kontaktpersonen eines Kindes',
  },
  {
    table: contactTargetGroups, column: 'contactId', kinds: [],
    reason: 'das Adressbuch der Einrichtung (Schulen, Ämter), nicht die Kontaktpersonen eines Kindes',
  },
  {
    table: schoolDistricts, column: 'contactId', kinds: [],
    reason: 'die Schulbezirksliste: Sie verweist auf eine Schule im Adressbuch und enthält keine Personendaten',
  },
]

/** Tables reached from a child by ON DELETE CASCADE that the Auskunft does not export, with the reason. */
export const CHILD_CASCADE_EXCLUDED: { table: SQLiteTable; reason: string }[] = [
  { table: staffTalkForms, reason: 'reached only through forms: a Bogen of a child is never the Bogen of a staff talk' },
  {
    table: teamMeetingParticipants,
    reason: 'reached only through forms → team_meetings: the minutes of a team meeting never belong to a child (they are searched by name)',
  },
]

/** What the Auskunft does not contain although it may hold the person's data in another form, per kind, for the Hinweise. */
export function notIncludedNotes(kind: ExportKind): string[] {
  return [
    'Datensicherungen enthalten dieselben Daten wie die App zum Zeitpunkt der Sicherung (höchstens 14 Tage alt).',
    ...EXCLUDED_COLUMNS.filter(entry => entry.kinds.includes(kind)).map(entry => `Nicht enthalten: ${entry.reason}.`),
  ]
}
