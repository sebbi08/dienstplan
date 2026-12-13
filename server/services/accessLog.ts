import { and, count, desc, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import {
  ACCESS_ACTION_LABELS, ACCESS_DEVICE_LABELS, ACCESS_GROUP_LABELS, ACCESS_LOG_DEDUPE_MINUTES, ACCESS_LOG_EXPORT_MAX, ACCESS_LOG_PAGE_SIZE,
  ACCESS_LOG_RETENTION_MONTHS, ACCESS_SUBJECT_LABELS, DEDUPED_ACTIONS, ROLE_LOG_LABELS, SYSTEM_ACTOR, accessGroupActions,
  tabletActorName,
  type AccessAction, type AccessDevice, type AccessGroup, type AccessSubjectKind,
} from '../../shared/domain/accessLog'
import { CSV_BOM, csvField, csvText } from '../../shared/domain/cashCsv'
import { addDays, todayIso } from '../../shared/domain/dates'
import { berlinInstant } from '../../shared/domain/tablet'
import { foldCategoryName } from '../../shared/domain/templateCategories'
import type { IsoDate } from '../../shared/domain/types'
import type { AccessLogEntryDto, AccessLogPageDto, Role, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import {
  accessLog, applicantVisits, bemProcesses, bemSteps, childContacts, childDevelopmentDocs, childDocuments, childFormPdfs, childGroupChanges,
  childIfsgCases, childNotes, childParentMeetings, children, employeeDocuments, employeeEmergencyContacts, employees,
  employeeTrainings, facilities, formAttachments, forms, longAbsences, maternityCases, parentalLeaves, users,
} from '../db/schema'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'

/**
 * „Zugriffsprotokoll“ (shared/domain/accessLog.ts): the one place that writes it (logAccess), the Träger's view of it
 * and the purge after ACCESS_LOG_RETENTION_MONTHS. Nothing here updates or deletes a row but the purge.
 */

/** Who acted, as the log names them. */
export interface AccessActor {
  /** Their account; null for a person without account at the tablet and for the app itself. */
  userId: number | null
  name: string
  device: AccessDevice
  /** The facility it happened in (the tablet's; the active one of an account); null = none. */
  facilityId: number | null
}

/**
 * Whoever the request acts as: a child viewer (requireChildPermission: at the tablet the person who unlocked it, with
 * their name), a signed-in account (requirePermission / requireUser; the tablet's own account names the tablet), or an
 * actor built by hand (the app itself, a sign-in).
 */
export type AccessActorSource = AccessActor | ChildViewer | SessionUser

/** Whose data, with the name as shown now (kept in the row when the record goes). */
export interface AccessSubject {
  kind: AccessSubjectKind
  id: number | null
  label: string
  /** The record's facility, preferred over the actor's for the row (the Träger works across facilities). */
  facilityId?: number | null
}

/** A list, the backup, a role's settings: nobody's record in particular. */
export const NO_SUBJECT: AccessSubject = { kind: 'system', id: null, label: '' }

/** The app itself (the daily run, by hand-free deletions). */
export const SYSTEM_ACTOR_SOURCE: AccessActor = { userId: null, name: SYSTEM_ACTOR, device: 'office', facilityId: null }

export interface AccessEvent {
  action: AccessAction
  subject?: AccessSubject | null
  /** The document, form, case … the event concerns (no contents; part of the dedupe). */
  objectId?: number | null
  /** A few words: the kind of document, „vertraulich“, the list's name, the section changed. Never contents. */
  detail?: string
}

/** A facility's name ('' for none). */
export function facilityName(db: Db, facilityId: number | null): string {
  if (facilityId === null) return ''
  return db.select({ name: facilities.name }).from(facilities).where(eq(facilities.id, facilityId)).get()?.name ?? ''
}

/** The name an account is logged with: its employee's name, else the user name. */
function accountName(db: Db, user: Pick<SessionUser, 'username' | 'employeeId'>): string {
  if (user.employeeId === null) return user.username
  return db.select({ name: employees.name }).from(employees).where(eq(employees.id, user.employeeId)).get()?.name ?? user.username
}

/** The actor as the log names them (one read for an account's name; a child viewer brings its own). */
export function accessActorOf(db: Db, source: AccessActorSource): AccessActor {
  if ('device' in source) return source
  if ('onTablet' in source) {
    return { userId: source.id, name: source.name, device: source.onTablet ? 'tablet' : 'office', facilityId: source.facilityId }
  }
  if (source.role === 'terminal') {
    return { userId: source.id, name: tabletActorName(facilityName(db, source.facilityId)), device: 'tablet', facilityId: source.facilityId }
  }
  return { userId: source.id, name: accountName(db, source), device: 'office', facilityId: source.facilityId }
}

const childLabel = (row: { firstName: string; lastName: string }) => `${row.firstName} ${row.lastName}`.trim()

/** The child as a subject; null when there is no such child (the request then fails anyway). */
export function childSubject(db: Db, childId: number): AccessSubject | null {
  const row = db.select({ firstName: children.firstName, lastName: children.lastName, facilityId: children.facilityId })
    .from(children).where(eq(children.id, childId)).get()
  return row ? { kind: 'child', id: childId, label: childLabel(row), facilityId: row.facilityId } : null
}

export function employeeSubject(db: Db, employeeId: number): AccessSubject | null {
  const row = db.select({ name: employees.name, facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()
  return row ? { kind: 'employee', id: employeeId, label: row.name, facilityId: row.facilityId } : null
}

/** An account: „Name (user name)“ when it is linked to an employee, else the user name. */
export function userSubject(db: Db, userId: number): AccessSubject | null {
  const row = db.select({ username: users.username, employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).get()
  if (!row) return null
  const name = accountName(db, row)
  return { kind: 'user', id: userId, label: name === row.username ? row.username : `${name} (${row.username})` }
}

export function applicantSubject(db: Db, applicantId: number): AccessSubject | null {
  const row = db.select({ name: applicantVisits.name, facilityId: applicantVisits.facilityId }).from(applicantVisits)
    .where(eq(applicantVisits.id, applicantId)).get()
  return row ? { kind: 'applicant', id: applicantId, label: row.name, facilityId: row.facilityId } : null
}

interface OwnedRow { table: SQLiteTable; id: SQLiteColumn; owner: SQLiteColumn; kind: 'child' | 'employee' }

/** Rows that belong to one child's record or one employee's personnel file, by the route's id. */
const OWNED = {
  childDocument: { table: childDocuments, id: childDocuments.id, owner: childDocuments.childId, kind: 'child' },
  childContact: { table: childContacts, id: childContacts.id, owner: childContacts.childId, kind: 'child' },
  childFormPdf: { table: childFormPdfs, id: childFormPdfs.id, owner: childFormPdfs.childId, kind: 'child' },
  developmentDoc: { table: childDevelopmentDocs, id: childDevelopmentDocs.id, owner: childDevelopmentDocs.childId, kind: 'child' },
  parentMeeting: { table: childParentMeetings, id: childParentMeetings.id, owner: childParentMeetings.childId, kind: 'child' },
  childNote: { table: childNotes, id: childNotes.id, owner: childNotes.childId, kind: 'child' },
  ifsgCase: { table: childIfsgCases, id: childIfsgCases.id, owner: childIfsgCases.childId, kind: 'child' },
  groupChange: { table: childGroupChanges, id: childGroupChanges.id, owner: childGroupChanges.childId, kind: 'child' },
  employeeDocument: { table: employeeDocuments, id: employeeDocuments.id, owner: employeeDocuments.employeeId, kind: 'employee' },
  employeeEmergencyContact: {
    table: employeeEmergencyContacts, id: employeeEmergencyContacts.id, owner: employeeEmergencyContacts.employeeId, kind: 'employee',
  },
  employeeTraining: { table: employeeTrainings, id: employeeTrainings.id, owner: employeeTrainings.employeeId, kind: 'employee' },
  bemProcess: { table: bemProcesses, id: bemProcesses.id, owner: bemProcesses.employeeId, kind: 'employee' },
  maternityCase: { table: maternityCases, id: maternityCases.id, owner: maternityCases.employeeId, kind: 'employee' },
  parentalLeave: { table: parentalLeaves, id: parentalLeaves.id, owner: parentalLeaves.employeeId, kind: 'employee' },
  longAbsence: { table: longAbsences, id: longAbsences.id, owner: longAbsences.employeeId, kind: 'employee' },
} as const satisfies Record<string, OwnedRow>
export type OwnedKind = keyof typeof OWNED

/** Whose record the row `id` of `kind` belongs to; null when there is no such row (the request then fails anyway). */
export function ownerSubject(db: Db, kind: OwnedKind, id: number): AccessSubject | null {
  const spec: OwnedRow = OWNED[kind]
  const row = db.select({ owner: spec.owner }).from(spec.table).where(eq(spec.id, id)).get() as { owner: number | null } | undefined
  if (!row || row.owner === null) return null
  return spec.kind === 'child' ? childSubject(db, row.owner) : employeeSubject(db, row.owner)
}

/** The child or employee a form (Bogen, accident report) is about; null for a form of nobody's record. */
export function formSubject(db: Db, formId: number): AccessSubject | null {
  const row = db.select({ childId: forms.childId, employeeId: forms.employeeId }).from(forms).where(eq(forms.id, formId)).get()
  if (row?.childId != null) return childSubject(db, row.childId)
  if (row?.employeeId != null) return employeeSubject(db, row.employeeId)
  return null
}

/** The employee a step of a BEM belongs to. */
export function bemStepSubject(db: Db, stepId: number): AccessSubject | null {
  const row = db.select({ processId: bemSteps.processId }).from(bemSteps).where(eq(bemSteps.id, stepId)).get()
  return row ? ownerSubject(db, 'bemProcess', row.processId) : null
}

/** The record an attachment of an accident report belongs to. */
export function attachmentSubject(db: Db, attachmentId: number): AccessSubject | null {
  const row = db.select({ formId: formAttachments.formId }).from(formAttachments).where(eq(formAttachments.id, attachmentId)).get()
  return row ? formSubject(db, row.formId) : null
}

/** `value IS other` (equal, NULL included). */
const same = (column: SQLiteColumn, value: string | number | null): SQL => sql`${column} IS ${value}`

/**
 * Appends an entry (the only write of the log besides the purge). An event in DEDUPED_ACTIONS that the same actor
 * (account, name, device) already caused for the same subject, object and detail within ACCESS_LOG_DEDUPE_MINUTES is
 * not written again (one indexed read). A subject of null – the record was not found – writes nothing: the request
 * fails anyway. Answers whether a row was written.
 */
export function logAccess(db: Db, source: AccessActorSource, event: AccessEvent, now: Date = new Date()): boolean {
  if (event.subject === null) return false
  const actor = accessActorOf(db, source)
  const subject = event.subject ?? NO_SUBJECT
  const row = {
    at: now.toISOString(),
    actorUserId: actor.userId,
    actorName: actor.name,
    device: actor.device,
    facilityId: subject.facilityId ?? actor.facilityId,
    action: event.action,
    subjectKind: subject.kind,
    subjectId: subject.id,
    subjectLabel: subject.label,
    objectId: event.objectId ?? null,
    detail: event.detail ?? '',
  }
  if (DEDUPED_ACTIONS.has(event.action)) {
    const since = new Date(now.getTime() - ACCESS_LOG_DEDUPE_MINUTES * 60_000).toISOString()
    const seen = db.select({ id: accessLog.id }).from(accessLog).where(and(
      eq(accessLog.subjectKind, row.subjectKind), same(accessLog.subjectId, row.subjectId), gte(accessLog.at, since), lte(accessLog.at, row.at),
      eq(accessLog.action, row.action), same(accessLog.actorUserId, row.actorUserId), eq(accessLog.actorName, row.actorName),
      eq(accessLog.device, row.device), same(accessLog.objectId, row.objectId), eq(accessLog.detail, row.detail),
    )).limit(1).get()
    if (seen) return false
  }
  db.insert(accessLog).values(row).run()
  return true
}

/** The day `months` calendar months before `now` (UTC), as the moment the purge keeps from. */
function monthsBefore(now: Date, months: number): string {
  const cutoff = new Date(now.getTime())
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months)
  return cutoff.toISOString()
}

/** The daily run: deletes the entries older than ACCESS_LOG_RETENTION_MONTHS; answers how many. */
export function purgeAccessLog(db: Db, now: Date = new Date()): number {
  return db.delete(accessLog).where(lt(accessLog.at, monthsBefore(now, ACCESS_LOG_RETENTION_MONTHS))).run().changes
}

export interface AccessLogFilter {
  from?: IsoDate
  to?: IsoDate
  /** A part of the actor's name. */
  actor?: string
  /** A part of the subject's name (child, employee, account, applicant). */
  subject?: string
  group?: AccessGroup
  facilityId?: number
}

/** The default period: the last 30 days up to today (Berlin). */
export const DEFAULT_PERIOD_DAYS = 30

/** The period the filter names, the default filled in and turned around when given backwards. */
export function accessLogPeriod(filter: AccessLogFilter, now: Date = new Date()): { from: IsoDate; to: IsoDate } {
  const to = filter.to ?? todayIso(now)
  const from = filter.from ?? addDays(to, -(DEFAULT_PERIOD_DAYS - 1))
  return from <= to ? { from, to } : { from: to, to: from }
}

/** A name part as a LIKE pattern over the folded name (umlauts and case as the app compares names; % and _ literal). */
function namePattern(part: string): string {
  return `%${foldCategoryName(part).replace(/[\\%_]/g, char => `\\${char}`)}%`
}

function conditions(filter: AccessLogFilter, period: { from: IsoDate; to: IsoDate }): SQL[] {
  const where: SQL[] = [
    gte(accessLog.at, new Date(berlinInstant(period.from, 0)).toISOString()),
    lt(accessLog.at, new Date(berlinInstant(period.to, 1440)).toISOString()),
  ]
  if (filter.actor) where.push(sql`app_fold_name(${accessLog.actorName}) LIKE ${namePattern(filter.actor)} ESCAPE '\\'`)
  if (filter.subject) where.push(sql`app_fold_name(${accessLog.subjectLabel}) LIKE ${namePattern(filter.subject)} ESCAPE '\\'`)
  if (filter.group) where.push(inArray(accessLog.action, accessGroupActions(filter.group)))
  if (filter.facilityId !== undefined) where.push(eq(accessLog.facilityId, filter.facilityId))
  return where
}

function entries(db: Db, where: SQL[], limit: number, offset: number): AccessLogEntryDto[] {
  return db.select({
    id: accessLog.id, at: accessLog.at, actorName: accessLog.actorName, device: accessLog.device, facilityName: facilities.name,
    action: accessLog.action, subjectKind: accessLog.subjectKind, subjectLabel: accessLog.subjectLabel, detail: accessLog.detail,
  }).from(accessLog).leftJoin(facilities, eq(facilities.id, accessLog.facilityId))
    .where(and(...where)).orderBy(desc(accessLog.at), desc(accessLog.id)).limit(limit).offset(offset).all()
}

/** A page of the filtered log, newest first. */
export function listAccessLog(db: Db, filter: AccessLogFilter, page = 1, now: Date = new Date()): AccessLogPageDto {
  const period = accessLogPeriod(filter, now)
  const where = conditions(filter, period)
  const total = db.select({ n: count() }).from(accessLog).where(and(...where)).get()?.n ?? 0
  return {
    entries: entries(db, where, ACCESS_LOG_PAGE_SIZE, (page - 1) * ACCESS_LOG_PAGE_SIZE),
    total, page, pageSize: ACCESS_LOG_PAGE_SIZE, ...period,
  }
}

/** The whole filtered view for the printout and the Excel file (at most ACCESS_LOG_EXPORT_MAX entries, newest first). */
export function exportAccessLog(db: Db, filter: AccessLogFilter, now: Date = new Date()): AccessLogPageDto {
  const period = accessLogPeriod(filter, now)
  const where = conditions(filter, period)
  const total = db.select({ n: count() }).from(accessLog).where(and(...where)).get()?.n ?? 0
  return { entries: entries(db, where, ACCESS_LOG_EXPORT_MAX, 0), total, page: 1, pageSize: ACCESS_LOG_EXPORT_MAX, ...period }
}

const berlinTime = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** How the viewer, the printout and the Excel file name an entry's subject: „Kind: Mia Sonne“. */
export function subjectText(entry: Pick<AccessLogEntryDto, 'subjectKind' | 'subjectLabel'>): string {
  const kind = ACCESS_SUBJECT_LABELS[entry.subjectKind]
  return kind && entry.subjectLabel ? `${kind}: ${entry.subjectLabel}` : entry.subjectLabel
}

/** „Zugriffsprotokoll“ as an Excel file (semicolon CSV, UTF-8 with BOM, like the cash book's). */
export function accessLogCsv(view: AccessLogPageDto): { filename: string; body: string } {
  const line = (fields: string[]) => fields.map(value => csvField(csvText(value))).join(';')
  const lines = [
    line(['Zeitpunkt', 'Wer', 'Gerät', 'Einrichtung', 'Was', 'Wessen Daten', 'Detail']),
    ...view.entries.map(entry => line([
      berlinTime.format(new Date(entry.at)), entry.actorName, ACCESS_DEVICE_LABELS[entry.device], entry.facilityName ?? '',
      ACCESS_ACTION_LABELS[entry.action], subjectText(entry), entry.detail,
    ])),
  ]
  return { filename: `Zugriffsprotokoll-${view.from}-bis-${view.to}.csv`, body: `${CSV_BOM}${lines.join('\r\n')}\r\n` }
}

/** The filter in a few words, for the log's own entry when it is printed or exported (the typed names left out). */
export function filterDetail(db: Db, filter: AccessLogFilter, period: { from: IsoDate; to: IsoDate }): string {
  return [
    `${period.from} bis ${period.to}`,
    filter.group ? `Art ${ACCESS_GROUP_LABELS[filter.group]}` : '',
    filter.actor ? 'Filter Person' : '',
    filter.subject ? 'Filter betroffene Person' : '',
    filter.facilityId !== undefined ? `Einrichtung ${facilityName(db, filter.facilityId)}` : '',
  ].filter(Boolean).join(', ')
}

/** The person at the tablet who unlocked it with their PIN: their active account (if any) and name, at the tablet. */
export function tabletPersonActor(db: Db, facilityId: number, employeeId: number): AccessActor {
  const employee = db.select({ name: employees.name }).from(employees).where(eq(employees.id, employeeId)).get()
  const account = db.select({ id: users.id }).from(users).where(and(eq(users.employeeId, employeeId), eq(users.active, true))).get()
  return { userId: account?.id ?? null, name: employee?.name ?? '', device: 'tablet', facilityId }
}

/** What a change of an account did, in a few words: „Rolle Mitarbeiter → Leitung, deaktiviert, Mitarbeiter verknüpft“. */
export function userChangeDetail(db: Db, before: { role: Role; active: boolean; employeeId: number | null } | undefined, userId: number): string {
  const after = db.select({ role: users.role, active: users.active, employeeId: users.employeeId }).from(users).where(eq(users.id, userId)).get()
  if (!before || !after) return ''
  return [
    before.role !== after.role ? `Rolle ${ROLE_LOG_LABELS[before.role]} → ${ROLE_LOG_LABELS[after.role]}` : '',
    before.active !== after.active ? (after.active ? 'aktiviert' : 'deaktiviert') : '',
    before.employeeId !== after.employeeId ? 'Mitarbeiter-Verknüpfung geändert' : '',
  ].filter(Boolean).join(', ')
}

/** The answers of a PIN check that count as a failed attempt (wrong PIN, PIN locked now or already). */
const PIN_FAILURES: Record<string, string> = { pin_invalid: 'falsche PIN' }

/**
 * Runs an unlock of the tablet with a person's PIN (`unlock` checks it) and writes the attempt: a success as the person
 * (tabletPersonActor), a wrong or locked PIN as the tablet („Tablet ‹Einrichtung›“) on the person whose PIN was tried.
 * Other refusals (not on the tablet's list, no PIN) write nothing. `purpose` names what was unlocked.
 */
export function logPinAttempt<T>(
  db: Db, terminal: SessionUser & { facilityId: number }, employeeId: number, purpose: string, unlock: () => T, now: Date = new Date(),
): T {
  let result: T
  try {
    result = unlock()
  }
  catch (error) {
    const code = error instanceof ServiceError ? error.code : ''
    const locked = error instanceof ServiceError && error.statusCode === 423
    if (locked || code in PIN_FAILURES) {
      const detail = `${purpose}, ${locked ? 'PIN gesperrt' : PIN_FAILURES[code]}`
      logAccess(db, terminal, { action: 'access.tabletUnlockFailed', subject: employeeSubject(db, employeeId), detail }, now)
    }
    throw error
  }
  logAccess(db, tabletPersonActor(db, terminal.facilityId, employeeId), {
    action: 'access.tabletUnlock', subject: employeeSubject(db, employeeId), detail: purpose,
  }, now)
  return result
}

/** The role of an account as the log names it ('' for none). */
export function accountRoleLabel(db: Db, userId: number): string {
  const row = db.select({ role: users.role }).from(users).where(eq(users.id, userId)).get()
  return row ? ROLE_LOG_LABELS[row.role] : ''
}
