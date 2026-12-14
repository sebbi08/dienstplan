import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { DataExportMark } from '../../shared/domain/dataExport'
import type { Db } from '../db/client'
import {
  accessLog, applicantVisitDays, applicantVisits, balanceAdjustments, bemProcesses, bemSteps, calendarEventEmployees, changeLog,
  childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths, childAttendanceStays, childConsentAnswers,
  childContacts, childDevelopmentDocs, childDocuments, childFormPdfEditors, childFormPdfs, childGroupChanges, childIfsgCases, childMoves,
  childNotes, childParentMeetings, childPickupAnnouncements, children, contacts, contactTargetGroups, contactTargets, dayNotes,
  earlySickLeaves, employeeChildren, employeeDocuments, employeeEmergencyConsent, employeeEmergencyConsentLog,
  employeeEmergencyContactLog, employeeEmergencyContacts, employeeHours, employeePayroll, employeeRequirements, employees,
  employeeTrainings, entries, eventTrainingDays, facilityNotes, formAttachments, formEditors, formReads, formRevisions, forms,
  groupBookChanges, groupDayNotes, groupWeekNotes, helpOuts, ifsgDocuments, infoVisits, knowledgeConfirmations, knowledgeEntries,
  leaveEntitlements, leaveExtraDays, leaveForfeitReceipts, leavePlanners, leaveRequests, longAbsences, maternityCases, monthPlans,
  notifications, offlineStamps, parentalLeaveBirths, parentalLeaves, planUndoSteps, printTemplates, releaseSnapshots,
  requiredInspectionLog, requiredInspections, schoolDistrictLists, schoolDistricts, setupHidden, signRequestRecipients, signRequests,
  signUnlocks, staffingOverrides, staffLists, staffTalkForms, staffTalks, teamMeetingParticipants, teamMeetings, terminalUnlocks,
  timeDayNotes, timeRecordChanges, timeRecords, userBundleOverrides, users, visitDocuments, warningAcks, warningRules,
  weekTemplateEntries, cashEntries,
} from '../db/schema'

/**
 * The inventory of the Datenauskunft (Art. 15/20 DSGVO, server/services/dataExport.ts): every table that holds data
 * about a child (with its contacts, the parents' data) or an employee (with their accounts), and how its rows are found.
 * tests/services/dataExport.test.ts walks the schema and fails for any column that points at a child, a contact, an
 * employee or an account (by foreign key or by its name) unless it is covered here – as the column an area selects by
 * (`via`), a pointer inside an exported row (`refs`, with why it needs no selection of its own), a line of „Als
 * Bearbeiter erfasst“ (ACTOR_COLUMNS) or an exclusion with its reason (EXCLUDED_COLUMNS). Every column of an area's
 * table is exported (the generic engine reads them all); only files (`files`, into the folder „Dokumente“) and secrets
 * (`secret`: „gesetzt“/„nicht gesetzt“) are not written as values.
 */

export type ExportKind = 'child' | 'employee'

/** Whose data: the child's records (one person can have several after a move), or an employee and/or their accounts. */
export interface ExportContext {
  db: Db
  kind: ExportKind
  /** The child's records: the chosen one and those linked to it by moves (child_moves), oldest first. */
  childIds: number[]
  /** The employee (null: an account without employee). */
  employeeId: number | null
  /** The accounts: the employee's, or the chosen account. */
  userIds: number[]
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
  /** The columns rows are found by (for the coverage test). */
  via: string[]
  /** Pointer columns to a child, contact, employee, account or exported row that select nothing here, with why. */
  refs?: Record<string, string>
  /** Which rows; null = none for this person. */
  where: (ctx: ExportContext) => SQL | null
  /** A check in code after reading (the name search over shared texts). */
  filter?: (row: ExportRow, ctx: ExportContext) => boolean
  /** Columns written as „gesetzt“ / „nicht gesetzt“ only. */
  secret?: string[]
  files?: FileSpec
  /** A mark for every row of the area. */
  mark?: DataExportMark
  /** A mark of single rows. */
  rowMark?: (row: ExportRow) => DataExportMark | null
  /** The order of the rows (default: the table's id). */
  orderBy?: SQLiteColumn[]
}

/** `column IN (ids)`; nothing for an empty list (SQLite would read `IN ()` as an error in some versions). */
export function anyOf(column: SQLiteColumn, ids: readonly number[]): SQL {
  return ids.length ? inArray(column, [...ids]) : sql`0`
}

function memo<T>(ctx: ExportContext, key: string, compute: () => T): T {
  if (!ctx.memo.has(key)) ctx.memo.set(key, compute())
  return ctx.memo.get(key) as T
}

const ids = (rows: { id: number }[]) => rows.map(row => row.id)

/** The child's attendance days. */
const attendanceDayIds = (ctx: ExportContext) => memo(ctx, 'days', () =>
  ids(ctx.db.select({ id: childAttendanceDays.id }).from(childAttendanceDays).where(anyOf(childAttendanceDays.childId, ctx.childIds)).all()))

/** The child's info visits (taken over into the record). */
const infoVisitIds = (ctx: ExportContext) => memo(ctx, 'infoVisits', () =>
  ids(ctx.db.select({ id: infoVisits.id }).from(infoVisits).where(anyOf(infoVisits.childId, ctx.childIds)).all()))

/** The employee's applications (Bewerbung, Hospitation, Praktikum) that led to the employment. */
const applicantIds = (ctx: ExportContext) => memo(ctx, 'applicants', () => (ctx.employeeId === null ? [] :
  ids(ctx.db.select({ id: applicantVisits.id }).from(applicantVisits).where(eq(applicantVisits.employeeId, ctx.employeeId)).all())))

const talkIds = (ctx: ExportContext) => memo(ctx, 'talks', () => (ctx.employeeId === null ? [] :
  ids(ctx.db.select({ id: staffTalks.id }).from(staffTalks).where(eq(staffTalks.employeeId, ctx.employeeId)).all())))

/**
 * The forms („Bögen“) of the person: the child's Bögen and accident reports (also of a taken-over info visit); the
 * employee's accident reports, staff talk forms and forms of their application. Team minutes are found separately.
 */
export const personFormIds = (ctx: ExportContext) => memo(ctx, 'forms', () => {
  if (ctx.kind === 'child') {
    return ids(ctx.db.select({ id: forms.id }).from(forms)
      .where(or(anyOf(forms.childId, ctx.childIds), anyOf(forms.infoVisitId, infoVisitIds(ctx)))).all())
  }
  if (ctx.employeeId === null) return []
  const talkForms = ctx.db.select({ id: staffTalkForms.formId }).from(staffTalkForms).where(anyOf(staffTalkForms.talkId, talkIds(ctx))).all()
  return ids(ctx.db.select({ id: forms.id }).from(forms).where(or(
    eq(forms.employeeId, ctx.employeeId), anyOf(forms.id, ids(talkForms)), anyOf(forms.applicantVisitId, applicantIds(ctx)),
  )).all())
})

const formPdfIds = (ctx: ExportContext) => memo(ctx, 'formPdfs', () =>
  ids(ctx.db.select({ id: childFormPdfs.id }).from(childFormPdfs).where(anyOf(childFormPdfs.childId, ctx.childIds)).all()))

/** Whether a stored text names the person (the name search: whole words, case ignored). */
export function mentions(ctx: ExportContext, ...texts: unknown[]): boolean {
  const pattern = ctx.namePattern
  if (!pattern) return false
  return texts.some(text => typeof text === 'string' && text !== '' && pattern.test(text))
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

/** The facilities of the person: every facility of the child's records; the employee's home facility. */
const personFacilityIds = (ctx: ExportContext) => memo(ctx, 'facilities', () => {
  if (ctx.kind === 'child') {
    return [...new Set(ctx.db.select({ id: children.facilityId }).from(children).where(anyOf(children.id, ctx.childIds)).all().map(row => row.id))]
  }
  if (ctx.employeeId === null) return []
  return ctx.db.select({ id: employees.facilityId }).from(employees).where(eq(employees.id, ctx.employeeId)).all().map(row => row.id)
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

const employeeIs = (column: SQLiteColumn) => (ctx: ExportContext) => (ctx.employeeId === null ? null : eq(column, ctx.employeeId))
const childIn = (column: SQLiteColumn) => (ctx: ExportContext) => anyOf(column, ctx.childIds)
const userIn = (column: SQLiteColumn) => (ctx: ExportContext) => (ctx.userIds.length ? anyOf(column, ctx.userIds) : null)

const MIME_PDF = () => 'application/pdf'
const date = (value: unknown) => (typeof value === 'string' ? value.slice(0, 10) : '')
const join = (...parts: unknown[]) => parts.filter(part => typeof part === 'string' && part.trim() !== '').join(' ')

/** Who changed the row last, as an account: shown by name; the account's own export lists it under „Als Bearbeiter erfasst“. */
const EDITOR = 'Konto, das die Zeile angelegt oder geändert hat (Name wird genannt; beim Konto selbst unter „Als Bearbeiter erfasst“)'
const EDITOR_EMPLOYEE = 'Mitarbeiter, der die Zeile angelegt oder geändert hat (Name wird genannt; beim Mitarbeiter unter „Als Bearbeiter erfasst“)'
const IN_ROW = 'Verweis auf eine Zeile, die in dieser Auskunft schon steht'

/** The forms-related areas, for the forms found by `formIds` (the child's or the employee's). */
function formAreas(section: string, formIds: (ctx: ExportContext) => number[]): AreaSpec[] {
  return [
    {
      key: 'boegen', title: 'Bögen, Gesprächsbögen und Unfallanzeigen', section, table: forms, via: ['childId', 'employeeId', 'infoVisitId', 'applicantVisitId'],
      refs: {
        parentMeetingId: IN_ROW, sourceFormId: 'der Bogen, aus dem dieser kopiert wurde (Mitarbeitergespräch derselben Person)',
        createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE,
      },
      where: ctx => anyOf(forms.id, formIds(ctx)),
      // An accident report may name other children or witnesses.
      rowMark: row => (row.kind === 'accident' ? 'others' : null),
    },
    {
      key: 'bogen-anhaenge', title: 'Anhänge von Unfallanzeigen', section, table: formAttachments, via: ['formId'],
      refs: { uploadedByUserId: EDITOR, uploadedByEmployeeId: EDITOR_EMPLOYEE },
      where: ctx => anyOf(formAttachments.formId, formIds(ctx)),
      files: { blob: 'data', mime: row => String(row.mimeType), name: row => join(date(row.uploadedAt), 'Anhang', row.fileName) },
    },
    {
      key: 'bogen-verlauf', title: 'Verlauf der Bögen (frühere Antworten)', section, table: formRevisions, via: ['formId'],
      where: ctx => anyOf(formRevisions.formId, formIds(ctx)),
    },
    {
      key: 'bogen-freigaben', title: 'Freigaben zum Ausfüllen am Tablet', section, table: formEditors, via: ['formId'],
      refs: { employeeId: 'der freigeschaltete Mitarbeiter (Name wird genannt; bei ihm unter „Als Bearbeiter erfasst“)' },
      where: ctx => anyOf(formEditors.formId, formIds(ctx)), mark: 'recipients',
    },
    {
      key: 'bogen-gelesen', title: 'Wer die Bögen zuletzt geöffnet hat', section, table: formReads, via: ['formId'],
      refs: { userId: 'das Konto, das ihn geöffnet hat (Empfänger)', employeeId: 'die Person am Tablet, die ihn geöffnet hat (Empfänger)' },
      where: ctx => anyOf(formReads.formId, formIds(ctx)), mark: 'recipients',
    },
  ]
}

/** The access log about the person (who opened, changed, printed … their data): the recipients of Art. 15 Abs. 1 lit. c. */
const accessAboutChild: AreaSpec = {
  key: 'zugriffe', title: 'Zugriffsprotokoll: wer die Daten geöffnet, geändert, gedruckt oder exportiert hat', section: 'Zugriffe und Empfänger',
  table: accessLog, via: ['subjectId'], refs: { actorUserId: 'das Konto, das zugegriffen hat (Empfänger)' },
  where: ctx => and(eq(accessLog.subjectKind, 'child'), anyOf(accessLog.subjectId, ctx.childIds)) ?? null,
  mark: 'recipients', orderBy: [accessLog.at, accessLog.id],
}

export const CHILD_AREAS: AreaSpec[] = [
  {
    key: 'stammdaten', title: 'Stammdaten der Kinderakte', section: 'Stammdaten', table: children, via: ['id'],
    refs: {
      keyEducatorId: 'Bezugserzieher (Name wird genannt; beim Mitarbeiter unter „Als Bearbeiter erfasst“)',
      futureSchoolContactId: 'die künftige Schule aus dem Adressbuch (Name wird genannt)',
      masterUpdatedBy: EDITOR, contactsUpdatedBy: EDITOR, healthUpdatedBy: EDITOR, consentsUpdatedBy: EDITOR,
    },
    where: ctx => anyOf(children.id, ctx.childIds),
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
    key: 'infogespraech', title: 'Infogespräch vor der Vormerkung', section: 'Stammdaten', table: infoVisits, via: ['childId'],
    refs: { guidedByEmployeeId: 'wer das Gespräch geführt hat (Name wird genannt)', createdBy: EDITOR, updatedBy: EDITOR },
    where: childIn(infoVisits.childId),
  },
  {
    key: 'kontaktpersonen', title: 'Kontaktpersonen (Eltern, Abholberechtigte, Notfallkontakte)', section: 'Kontaktpersonen',
    table: childContacts, via: ['childId'], where: childIn(childContacts.childId), orderBy: [childContacts.childId, childContacts.sortOrder, childContacts.id],
    // A contact ban is noted about a person (and why): never hand it over unchecked. Contacts who are no guardians are other people.
    rowMark: row => (row.contactBan ? 'confidential' : row.isGuardian ? null : 'others'),
  },
  {
    key: 'einwilligungen', title: 'Einwilligungen und Erlaubnisse', section: 'Gesundheit und Einwilligungen', table: childConsentAnswers,
    via: ['childId'], where: childIn(childConsentAnswers.childId), orderBy: [childConsentAnswers.childId, childConsentAnswers.questionId],
  },
  {
    key: 'ifsg', title: 'Meldungen nach § 34 IfSG (Gesundheit)', section: 'Gesundheit und Einwilligungen', table: childIfsgCases, via: ['childId'],
    refs: { createdByUserId: EDITOR, readmissionAttachmentId: 'das Attest: ein Dokument der Kinderakte (unter „Dokumente“)' },
    where: childIn(childIfsgCases.childId),
  },
  {
    key: 'dokumente', title: 'Dokumente der Kinderakte', section: 'Dokumente', table: childDocuments, via: ['childId'], refs: { uploadedBy: EDITOR },
    where: childIn(childDocuments.childId),
    files: { blob: 'data', mime: row => String(row.mimeType), name: (row, show) => join(date(row.documentDate) || date(row.uploadedAt), show('documentTypeId'), row.title) },
    rowMark: row => (row.confidential ? 'confidential' : null),
  },
  {
    key: 'pdf-formulare', title: 'Ausgefüllte PDF-Formulare (Beobachtungen)', section: 'Dokumente', table: childFormPdfs, via: ['childId'],
    refs: { parentMeetingId: IN_ROW }, where: childIn(childFormPdfs.childId),
    files: { blob: 'data', mime: MIME_PDF, name: row => join(date(row.formDate), row.title) },
  },
  {
    key: 'pdf-formulare-freigaben', title: 'Freigaben der PDF-Formulare zum Ausfüllen am Tablet', section: 'Dokumente', table: childFormPdfEditors,
    via: ['pdfId'], refs: { employeeId: 'der freigeschaltete Mitarbeiter (Name wird genannt; bei ihm unter „Als Bearbeiter erfasst“)' },
    where: ctx => anyOf(childFormPdfEditors.pdfId, formPdfIds(ctx)), mark: 'recipients',
  },
  {
    key: 'infogespraech-dokumente', title: 'Unterlagen aus dem Infogespräch', section: 'Dokumente', table: visitDocuments, via: ['infoVisitId'],
    refs: { applicantVisitId: 'bei Unterlagen eines Infogesprächs leer', uploadedBy: EDITOR },
    where: ctx => anyOf(visitDocuments.infoVisitId, infoVisitIds(ctx)),
    files: { blob: 'data', mime: row => String(row.mimeType), name: row => join(date(row.uploadedAt), 'Infogespräch', row.title) },
  },
  {
    key: 'entwicklungsdokumentation', title: 'Entwicklungsdokumentation (erledigt am)', section: 'Entwicklung, Bögen und Gespräche',
    table: childDevelopmentDocs, via: ['childId'], refs: { doneByUserId: EDITOR, doneByEmployeeId: EDITOR_EMPLOYEE },
    where: childIn(childDevelopmentDocs.childId),
  },
  ...formAreas('Entwicklung, Bögen und Gespräche', personFormIds),
  {
    key: 'elterngespraeche', title: 'Elterngespräche', section: 'Entwicklung, Bögen und Gespräche', table: childParentMeetings, via: ['childId'],
    refs: { createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE }, where: childIn(childParentMeetings.childId),
    // The note of a parent meeting is for Leitung and Träger only.
    rowMark: row => (typeof row.note === 'string' && row.note.trim() ? 'confidential' : null),
  },
  {
    key: 'notizen', title: 'Notizen zum Kind', section: 'Entwicklung, Bögen und Gespräche', table: childNotes, via: ['childId'],
    refs: {
      educatorEmployeeId: 'die Erzieherin / der Erzieher der Notiz (Name wird genannt; bei ihr/ihm unter „Als Bearbeiter erfasst“)',
      createdByUserId: EDITOR, createdByEmployeeId: EDITOR_EMPLOYEE,
    },
    where: childIn(childNotes.childId),
  },
  {
    key: 'anwesenheit', title: 'Anwesenheitstage', section: 'Anwesenheit', table: childAttendanceDays, via: ['childId'],
    where: childIn(childAttendanceDays.childId), orderBy: [childAttendanceDays.date, childAttendanceDays.id],
  },
  {
    key: 'anwesenheit-zeiten', title: 'Kommen und Gehen (Abholung)', section: 'Anwesenheit', table: childAttendanceStays, via: ['dayId'],
    refs: { pickedUpContactId: 'die abholende Kontaktperson (unter „Kontaktpersonen“)' },
    where: ctx => anyOf(childAttendanceStays.dayId, attendanceDayIds(ctx)),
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
    where: childIn(childAttendanceMonths.childId), orderBy: [childAttendanceMonths.month],
  },
  {
    key: 'anwesenheit-aenderungen', title: 'Änderungsprotokoll der Anwesenheit', section: 'Anwesenheit', table: childAttendanceChanges,
    via: ['childId'], refs: { changedByUserId: EDITOR, changedByEmployeeId: EDITOR_EMPLOYEE },
    where: childIn(childAttendanceChanges.childId), mark: 'recipients',
  },
  {
    key: 'gruppenbuch-tage', title: 'Gruppenbuch: Tagestexte, in denen der Name vorkommt', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: groupDayNotes, via: [], where: ctx => anyOf(groupDayNotes.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others', orderBy: [groupDayNotes.date],
  },
  {
    key: 'gruppenbuch-wochen', title: 'Gruppenbuch: Wochenthemen, in denen der Name vorkommt', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: groupWeekNotes, via: [], where: ctx => anyOf(groupWeekNotes.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others', orderBy: [groupWeekNotes.weekStart],
  },
  {
    key: 'gruppenbuch-aenderungen', title: 'Gruppenbuch: Änderungen, in denen der Name vorkommt', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: groupBookChanges, via: [], refs: { changedByUserId: EDITOR, changedByEmployeeId: EDITOR_EMPLOYEE },
    where: ctx => anyOf(groupBookChanges.groupId, childGroupIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.before, row.after), mark: 'others', orderBy: [groupBookChanges.changedAt],
  },
  {
    key: 'notizen-einrichtung', title: 'Notizen der Einrichtung, in denen der Name vorkommt', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: facilityNotes, via: [], where: ctx => anyOf(facilityNotes.facilityId, personFacilityIds(ctx)),
    filter: (row, ctx) => mentions(ctx, row.text), mark: 'others',
  },
  {
    key: 'teamsitzungen', title: 'Teamsitzungen, in denen der Name vorkommt', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: teamMeetings, via: [], refs: { formId: 'das Protokoll (unter „Protokolle der Teamsitzungen“)' },
    where: ctx => anyOf(teamMeetings.id, teamMeetingIds(ctx)), mark: 'others',
  },
  {
    key: 'teamsitzungen-protokolle', title: 'Protokolle der Teamsitzungen', section: 'Erwähnungen in gemeinsamen Texten (Namenssuche)',
    table: forms, via: [], where: ctx => anyOf(forms.id, teamMinuteFormIds(ctx)), mark: 'others',
  },
  accessAboutChild,
]

export const EMPLOYEE_AREAS: AreaSpec[] = [
  {
    key: 'stammdaten', title: 'Stammdaten und Personalakte', section: 'Stammdaten', table: employees, via: ['id'], secret: ['pinHash'],
    where: ctx => (ctx.employeeId === null ? null : eq(employees.id, ctx.employeeId)),
  },
  {
    key: 'zugaenge', title: 'Zugänge (Benutzerkonten)', section: 'Stammdaten', table: users, via: ['id', 'employeeId'], secret: ['passwordHash'],
    where: ctx => anyOf(users.id, ctx.userIds),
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
    key: 'rueckgaengig', title: 'Rückgängig-Schritte im Dienstplan (werden nach kurzer Zeit gelöscht)', section: 'Dienstplan, Zeiten und Urlaub',
    table: planUndoSteps, via: ['userId'], secret: ['origin'], where: userIn(planUndoSteps.userId), mark: 'others',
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
    table: signRequestRecipients, via: ['employeeId'], refs: { requestId: 'die Anfrage (unter „Zum Unterschreiben gesendet“)', signedDocumentId: 'die unterschriebene Kopie (unter „Dokumente“)' },
    where: employeeIs(signRequestRecipients.employeeId),
  },
  {
    key: 'gespraeche', title: 'Mitarbeitergespräche', section: 'Gespräche, Unfälle und Gesundheit', table: staffTalks, via: ['employeeId'],
    refs: { createdBy: EDITOR }, where: employeeIs(staffTalks.employeeId),
  },
  {
    key: 'gespraeche-boegen', title: 'Bögen der Mitarbeitergespräche', section: 'Gespräche, Unfälle und Gesundheit', table: staffTalkForms,
    via: ['talkId'], refs: { formId: 'der Bogen (unter „Bögen“)' }, where: ctx => anyOf(staffTalkForms.talkId, talkIds(ctx)),
  },
  ...formAreas('Gespräche, Unfälle und Gesundheit', personFormIds),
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
  {
    key: 'bewerbung', title: 'Bewerbung, Hospitation oder Praktikum', section: 'Bewerbung', table: applicantVisits, via: ['employeeId'],
    refs: { mentorEmployeeId: 'die Mentorin / der Mentor (Name wird genannt)', createdBy: EDITOR, updatedBy: EDITOR },
    where: ctx => anyOf(applicantVisits.id, applicantIds(ctx)),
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
    key: 'zugriffe', title: 'Zugriffsprotokoll: wer die Daten geöffnet, geändert, gedruckt oder exportiert hat', section: 'Zugriffe und Empfänger',
    table: accessLog, via: ['subjectId'], refs: { actorUserId: 'das Konto, das zugegriffen hat (Empfänger)' },
    where: ctx => or(
      ctx.employeeId === null ? sql`0` : and(eq(accessLog.subjectKind, 'employee'), eq(accessLog.subjectId, ctx.employeeId)),
      and(eq(accessLog.subjectKind, 'user'), anyOf(accessLog.subjectId, ctx.userIds)),
      and(eq(accessLog.subjectKind, 'applicant'), anyOf(accessLog.subjectId, applicantIds(ctx))),
    ) ?? null,
    mark: 'recipients', orderBy: [accessLog.at, accessLog.id],
  },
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

export interface ActorColumn {
  table: SQLiteTable
  /** The JS key of the column. */
  column: string
  /** Whose id the column holds. */
  target: 'user' | 'employee'
  /** What the rows are, in a few words („Dokumente der Kinderakten hochgeladen“). */
  what: string
}

/**
 * „Als Bearbeiter erfasst“: columns that name an account or an employee as the one who did something to the data of
 * other people (uploaded, changed, released, confirmed …). The export counts them per column – it does not copy the
 * other people's records into the Auskunft (Art. 15 Abs. 4 DSGVO); the Träger can look them up if asked.
 */
export const ACTOR_COLUMNS: ActorColumn[] = [
  { table: entries, column: 'updatedBy', target: 'user', what: 'Dienstplan-Einträge zuletzt geändert' },
  { table: monthPlans, column: 'releasedBy', target: 'user', what: 'Dienstpläne freigegeben (aktueller Stand)' },
  { table: releaseSnapshots, column: 'releasedBy', target: 'user', what: 'Dienstpläne freigegeben (alle Freigaben)' },
  { table: changeLog, column: 'changedBy', target: 'user', what: 'Dienstplan-Änderungen vorgenommen' },
  { table: timeRecords, column: 'editedBy', target: 'user', what: 'Zeiterfassung bearbeitet' },
  { table: offlineStamps, column: 'checkedBy', target: 'user', what: 'Offline-Stempel geprüft' },
  { table: timeRecordChanges, column: 'actorId', target: 'user', what: 'Zeiterfassung korrigiert' },
  { table: leaveRequests, column: 'createdBy', target: 'user', what: 'Urlaubsanträge angelegt' },
  { table: leaveRequests, column: 'decidedBy', target: 'user', what: 'Urlaubsanträge entschieden' },
  { table: leaveForfeitReceipts, column: 'readBy', target: 'user', what: 'Resturlaub-Hinweise als gelesen bestätigt' },
  { table: requiredInspections, column: 'recordedBy', target: 'user', what: 'Einsicht in Pflichtdokumente vermerkt' },
  { table: employeeDocuments, column: 'uploadedBy', target: 'user', what: 'Dokumente in Personalakten hochgeladen' },
  { table: earlySickLeaves, column: 'createdBy', target: 'user', what: '„Im Dienst erkrankt“ eingetragen' },
  { table: children, column: 'masterUpdatedBy', target: 'user', what: 'Stammdaten von Kinderakten zuletzt geändert' },
  { table: children, column: 'contactsUpdatedBy', target: 'user', what: 'Kontaktpersonen von Kinderakten zuletzt geändert' },
  { table: children, column: 'healthUpdatedBy', target: 'user', what: 'Gesundheitsangaben von Kinderakten zuletzt geändert' },
  { table: children, column: 'consentsUpdatedBy', target: 'user', what: 'Einwilligungen von Kinderakten zuletzt geändert' },
  { table: children, column: 'keyEducatorId', target: 'employee', what: 'Bezugserzieher/in von Kindern' },
  { table: childGroupChanges, column: 'createdBy', target: 'user', what: 'Gruppenwechsel von Kindern eingetragen' },
  { table: childDocuments, column: 'uploadedBy', target: 'user', what: 'Dokumente in Kinderakten hochgeladen' },
  { table: childDevelopmentDocs, column: 'doneByUserId', target: 'user', what: 'Entwicklungsdokumentationen erledigt (Konto)' },
  { table: childDevelopmentDocs, column: 'doneByEmployeeId', target: 'employee', what: 'Entwicklungsdokumentationen erledigt' },
  { table: childIfsgCases, column: 'createdByUserId', target: 'user', what: 'Meldungen nach § 34 IfSG eingetragen' },
  { table: ifsgDocuments, column: 'uploadedBy', target: 'user', what: 'Unterlagen des Gesundheitsamts hochgeladen' },
  { table: childParentMeetings, column: 'createdByUserId', target: 'user', what: 'Elterngespräche eingetragen (Konto)' },
  { table: childParentMeetings, column: 'createdByEmployeeId', target: 'employee', what: 'Elterngespräche eingetragen' },
  { table: childNotes, column: 'createdByUserId', target: 'user', what: 'Notizen zu Kindern geschrieben (Konto)' },
  { table: childNotes, column: 'createdByEmployeeId', target: 'employee', what: 'Notizen zu Kindern geschrieben' },
  { table: childNotes, column: 'educatorEmployeeId', target: 'employee', what: 'als Erzieher/in in Notizen zu Kindern genannt' },
  { table: childAttendanceChanges, column: 'changedByUserId', target: 'user', what: 'Anwesenheit von Kindern geändert (Konto)' },
  { table: childAttendanceChanges, column: 'changedByEmployeeId', target: 'employee', what: 'Anwesenheit von Kindern geändert' },
  { table: childMoves, column: 'movedByUserId', target: 'user', what: 'Kinder in andere Einrichtungen verschoben' },
  { table: groupBookChanges, column: 'changedByUserId', target: 'user', what: 'Gruppenbuch geändert (Konto)' },
  { table: groupBookChanges, column: 'changedByEmployeeId', target: 'employee', what: 'Gruppenbuch geändert' },
  { table: printTemplates, column: 'uploadedBy', target: 'user', what: 'Vorlagen hochgeladen' },
  { table: staffingOverrides, column: 'updatedBy', target: 'user', what: 'Personalschlüssel-Werte geändert' },
  { table: warningAcks, column: 'acknowledgedBy', target: 'user', what: 'Hinweise im Dienstplan zur Kenntnis genommen' },
  { table: warningRules, column: 'createdBy', target: 'user', what: 'Hinweise im Dienstplan ausgeblendet' },
  { table: setupHidden, column: 'hiddenBy', target: 'user', what: '„Was noch fehlt“: Punkte ausgeblendet' },
  { table: cashEntries, column: 'createdBy', target: 'user', what: 'Kassenbuchungen angelegt' },
  { table: forms, column: 'createdByUserId', target: 'user', what: 'Unfallanzeigen ausgefüllt (Konto)' },
  { table: forms, column: 'createdByEmployeeId', target: 'employee', what: 'Unfallanzeigen ausgefüllt' },
  { table: formAttachments, column: 'uploadedByUserId', target: 'user', what: 'Anhänge an Unfallanzeigen hochgeladen (Konto)' },
  { table: formAttachments, column: 'uploadedByEmployeeId', target: 'employee', what: 'Anhänge an Unfallanzeigen hochgeladen' },
  { table: formReads, column: 'userId', target: 'user', what: 'Bögen geöffnet (Konto)' },
  { table: formReads, column: 'employeeId', target: 'employee', what: 'Bögen geöffnet (Tablet)' },
  { table: formEditors, column: 'employeeId', target: 'employee', what: 'zum Ausfüllen von Bögen freigeschaltet' },
  { table: childFormPdfEditors, column: 'employeeId', target: 'employee', what: 'zum Ausfüllen von PDF-Formularen freigeschaltet' },
  { table: staffTalks, column: 'createdBy', target: 'user', what: 'Mitarbeitergespräche angelegt' },
  { table: contacts, column: 'updatedBy', target: 'user', what: 'Adressbuch-Kontakte geändert' },
  { table: knowledgeEntries, column: 'createdBy', target: 'user', what: 'Wissen-Einträge angelegt' },
  { table: knowledgeEntries, column: 'updatedBy', target: 'user', what: 'Wissen-Einträge geändert' },
  { table: schoolDistrictLists, column: 'createdBy', target: 'user', what: 'Schulbezirkslisten angelegt' },
  { table: schoolDistrictLists, column: 'updatedBy', target: 'user', what: 'Schulbezirkslisten geändert' },
  { table: signRequests, column: 'createdBy', target: 'user', what: 'Dokumente zum Unterschreiben gesendet' },
  { table: infoVisits, column: 'createdBy', target: 'user', what: 'Infogespräche angelegt' },
  { table: infoVisits, column: 'updatedBy', target: 'user', what: 'Infogespräche geändert' },
  { table: infoVisits, column: 'guidedByEmployeeId', target: 'employee', what: 'Infogespräche geführt' },
  { table: applicantVisits, column: 'createdBy', target: 'user', what: 'Bewerbungen angelegt' },
  { table: applicantVisits, column: 'updatedBy', target: 'user', what: 'Bewerbungen geändert' },
  { table: applicantVisits, column: 'mentorEmployeeId', target: 'employee', what: 'Mentor/in bei Bewerbungen und Praktika' },
  { table: visitDocuments, column: 'uploadedBy', target: 'user', what: 'Unterlagen von Infogesprächen und Bewerbungen hochgeladen' },
  { table: terminalUnlocks, column: 'employeeId', target: 'employee', what: 'Tablet gerade mit PIN aufgeschlossen (Kinderakten)' },
  { table: signUnlocks, column: 'employeeId', target: 'employee', what: 'Tablet gerade zum Unterschreiben aufgeschlossen' },
]

/**
 * Columns pointing at a person that the Auskunft leaves out, with the reason (shown in the Hinweise of the Übersicht as
 * well, so the Träger can explain it).
 */
export const EXCLUDED_COLUMNS: { table: SQLiteTable; column: string; reason: string }[] = [
  {
    table: terminalUnlocks, column: 'terminalUserId',
    reason: 'Konto des Stempel-Tablets (kein Mensch); die Entsperrung selbst steht unter „Als Bearbeiter erfasst“',
  },
  {
    table: signUnlocks, column: 'terminalUserId',
    reason: 'Konto des Stempel-Tablets (kein Mensch); die Entsperrung selbst steht unter „Als Bearbeiter erfasst“',
  },
  {
    table: staffLists, column: 'employeeIds',
    reason: 'gespeicherte Mitarbeiter-Liste: nur die Auswahl (Nummern), die Daten liest die Liste beim Öffnen aus der Personalakte',
  },
  {
    table: contactTargets, column: 'contactId',
    reason: 'Adressbuch der Einrichtung (geschäftliche Kontakte wie Schulen und Ämter), nicht die Kontaktpersonen eines Kindes',
  },
  {
    table: contactTargetGroups, column: 'contactId',
    reason: 'Adressbuch der Einrichtung (geschäftliche Kontakte wie Schulen und Ämter), nicht die Kontaktpersonen eines Kindes',
  },
  {
    table: schoolDistricts, column: 'contactId',
    reason: 'Schulbezirksliste: verweist auf eine Schule im Adressbuch, keine Personendaten',
  },
]

/**
 * What the Auskunft does not contain although it may hold the person's data in another form, for the Hinweise.
 */
export const NOT_INCLUDED_NOTES = [
  'Freigegebene Dienstpläne werden als Kopie des ganzen Monats für alle Mitarbeitenden aufbewahrt; die Dienste der Person stehen unter „Dienstplan-Einträge“.',
  'Datensicherungen enthalten dieselben Daten wie die App zum Zeitpunkt der Sicherung (höchstens 14 Tage alt).',
  'Namen, die nur als Text gespeichert sind (z. B. „geändert von“), werden genannt, wo sie bei den Daten der Person stehen; gemeinsame Texte (Gruppenbuch, Teamsitzungen, Notizen, Infozeilen) wurden nach dem Namen durchsucht.',
]
