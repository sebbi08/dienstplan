import { and, count, desc, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import {
  ACCESS_ACTION_LABELS, ACCESS_DEVICE_LABELS, ACCESS_GROUP_LABELS, ACCESS_LOG_DEDUPE_MINUTES, ACCESS_LOG_FLOOD_MINUTES,
  ACCESS_LOG_PAGE_SIZE, ACCESS_LOG_PRINT_MAX, ACCESS_LOG_RETENTION_MONTHS, DEDUPED_ACTIONS, FLOOD_ACTIONS, ROLE_LOG_LABELS,
  accessGroupActions, accessSubjectText, tabletActorName,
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
  childIfsgCases, childNotes, childParentMeetings, children, employeeDocuments, employeeEmergencyContacts, employeeRequirements,
  employees, employeeTrainings, facilities, formAttachments, forms, longAbsences, maternityCases, parentalLeaves, staffTalkForms,
  infoVisits, staffTalks, users, visitDocuments,
} from '../db/schema'
import type { ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'

/**
 * „Zugriffsprotokoll“ (shared/domain/accessLog.ts): the one place that writes it (logAccess), the Träger's view of it
 * and the purge after ACCESS_LOG_RETENTION_MONTHS. Nothing here updates or deletes a row but the purge.
 */

/** Who acted, as the log names them. */
export interface AccessActor {
  /** Their account; null for a person without account at the tablet and for a sign-in attempt. */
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


export interface AccessEvent {
  action: AccessAction
  subject?: AccessSubject | null
  /** The document, form, case … the event concerns (no contents; part of the dedupe). */
  objectId?: number | null
  /** A few words: the kind of document, „vertraulich“, the list's name, the section changed. Never contents. */
  detail?: string
  /**
   * Written every time, never merged with an earlier entry: a deletion, a download or a print inside an action that is
   * otherwise deduplicated, a wrong password or PIN (capped by the lock), the attempt that locks.
   */
  always?: boolean
  /**
   * Merged with an equal entry of the last ACCESS_LOG_DEDUPE_MINUTES like the opening actions, for an action that is
   * otherwise written every time (a printout opened again right after it was made: the server's PDF copy and the tab).
   */
  merge?: boolean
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

/** An account as the actor (e.g. a password check outside a request's session user). */
export function accountActor(db: Db, user: Pick<SessionUser, 'id' | 'username' | 'employeeId' | 'facilityId'>): AccessActor {
  return { userId: user.id, name: accountName(db, user), device: 'office', facilityId: user.facilityId }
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

/** The family of an Infogespräch („Familie Müller (Mia)“); only its Datenauskunft is logged, the visit itself is not. */
export function infoVisitSubject(db: Db, visitId: number): AccessSubject | null {
  const row = db.select({ familyName: infoVisits.familyName, childFirstName: infoVisits.childFirstName, facilityId: infoVisits.facilityId })
    .from(infoVisits).where(eq(infoVisits.id, visitId)).get()
  if (!row) return null
  const label = [row.familyName ? `Familie ${row.familyName}` : 'Familie', row.childFirstName ? `(${row.childFirstName})` : ''].filter(Boolean).join(' ')
  return { kind: 'infoVisit', id: visitId, label, facilityId: row.facilityId }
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
  staffTalk: { table: staffTalks, id: staffTalks.id, owner: staffTalks.employeeId, kind: 'employee' },
  employeeRequirement: { table: employeeRequirements, id: employeeRequirements.id, owner: employeeRequirements.employeeId, kind: 'employee' },
} as const satisfies Record<string, OwnedRow>
export type OwnedKind = keyof typeof OWNED

/** Whose record the row `id` of `kind` belongs to; null when there is no such row (the request then fails anyway). */
export function ownerSubject(db: Db, kind: OwnedKind, id: number): AccessSubject | null {
  const spec: OwnedRow = OWNED[kind]
  const row = db.select({ owner: spec.owner }).from(spec.table).where(eq(spec.id, id)).get() as { owner: number | null } | undefined
  if (!row || row.owner === null) return null
  return spec.kind === 'child' ? childSubject(db, row.owner) : employeeSubject(db, row.owner)
}

/** The child or employee a form (Bogen, accident report, staff talk form) is about; null for a form of nobody's record. */
export function formSubject(db: Db, formId: number): AccessSubject | null {
  const row = db.select({ childId: forms.childId, employeeId: forms.employeeId }).from(forms).where(eq(forms.id, formId)).get()
  if (row?.childId != null) return childSubject(db, row.childId)
  if (row?.employeeId != null) return employeeSubject(db, row.employeeId)
  const talk = db.select({ talkId: staffTalkForms.talkId }).from(staffTalkForms).where(eq(staffTalkForms.formId, formId)).get()
  return talk ? ownerSubject(db, 'staffTalk', talk.talkId) : null
}

/** The applicant a document of „Bewerbungen & Hospitationen“ belongs to; null for one of an info visit (not logged). */
export function visitDocumentSubject(db: Db, documentId: number): AccessSubject | null {
  const row = db.select({ applicantId: visitDocuments.applicantVisitId }).from(visitDocuments).where(eq(visitDocuments.id, documentId)).get()
  return row?.applicantId != null ? applicantSubject(db, row.applicantId) : null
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

/** How many minutes back an equal entry keeps this one from being written (0 = written every time). */
function dedupeMinutes(event: AccessEvent): number {
  if (event.always) return 0
  if (event.merge || DEDUPED_ACTIONS.has(event.action)) return ACCESS_LOG_DEDUPE_MINUTES
  if (FLOOD_ACTIONS.has(event.action)) return ACCESS_LOG_FLOOD_MINUTES
  return 0
}

/**
 * Appends an entry (the only write of the log besides the purge). An event that the same actor (account, name, device)
 * already caused for the same subject, object and detail within its window (dedupeMinutes: opening and changing 10
 * minutes, cheap failed attempts 1 minute) is not written again (one indexed read). A subject of null – the record was
 * not found – writes nothing: the request fails anyway. Answers whether a row was written.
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
  const minutes = dedupeMinutes(event)
  if (minutes > 0) {
    const since = new Date(now.getTime() - minutes * 60_000).toISOString()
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

/**
 * The same moment `months` calendar months before `now` (UTC), as the moment the purge keeps from; a day the month
 * does not have becomes its last (29 February → 28 February, never 1 March).
 */
export function monthsBefore(now: Date, months: number): string {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1))
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(now.getUTCDate(), lastDay),
    now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds())).toISOString()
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

/** A name folded for the search: case ignored, ä/ö/ü as a/o/u, ß as ss („Muller“ finds „Müller“). */
export function foldSearchName(name: string): string {
  return foldCategoryName(name).replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u')
}

/** The same folding in SQL, over a column (app_fold_name: lower case and ß, then the umlauts). */
const foldedColumn = (column: SQLiteColumn): SQL =>
  sql`replace(replace(replace(app_fold_name(${column}), 'ä', 'a'), 'ö', 'o'), 'ü', 'u')`

/** A name part as a LIKE pattern over the folded name (% and _ literal). */
function namePattern(part: string): string {
  return `%${foldSearchName(part).replace(/[\\%_]/g, char => `\\${char}`)}%`
}

function conditions(filter: AccessLogFilter, period: { from: IsoDate; to: IsoDate }): SQL[] {
  const where: SQL[] = [
    gte(accessLog.at, new Date(berlinInstant(period.from, 0)).toISOString()),
    lt(accessLog.at, new Date(berlinInstant(period.to, 1440)).toISOString()),
  ]
  if (filter.actor) where.push(sql`${foldedColumn(accessLog.actorName)} LIKE ${namePattern(filter.actor)} ESCAPE '\\'`)
  if (filter.subject) where.push(sql`${foldedColumn(accessLog.subjectLabel)} LIKE ${namePattern(filter.subject)} ESCAPE '\\'`)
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

/** The filtered view for the printout: at most ACCESS_LOG_PRINT_MAX entries, newest first (the page says when cut). */
export function printAccessLog(db: Db, filter: AccessLogFilter, now: Date = new Date()): AccessLogPageDto {
  const period = accessLogPeriod(filter, now)
  const where = conditions(filter, period)
  const total = db.select({ n: count() }).from(accessLog).where(and(...where)).get()?.n ?? 0
  return { entries: entries(db, where, ACCESS_LOG_PRINT_MAX, 0), total, page: 1, pageSize: ACCESS_LOG_PRINT_MAX, ...period }
}

/** Rows read at a time for the Excel file. */
const CSV_CHUNK = 5000

const berlinTime = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/**
 * „Zugriffsprotokoll“ as an Excel file (semicolon CSV, UTF-8 with BOM, like the cash book's): every entry of the
 * filtered view, newest first, read in chunks (the log holds at most 12 months).
 */
export function accessLogCsv(
  db: Db, filter: AccessLogFilter, now: Date = new Date(),
): { filename: string; body: string; total: number; from: IsoDate; to: IsoDate } {
  const period = accessLogPeriod(filter, now)
  const where = conditions(filter, period)
  const line = (fields: string[]) => fields.map(value => csvField(csvText(value))).join(';')
  const lines = [line(['Zeitpunkt', 'Wer', 'Gerät', 'Einrichtung', 'Was', 'Wessen Daten', 'Detail'])]
  for (let offset = 0; ; offset += CSV_CHUNK) {
    const chunk = entries(db, where, CSV_CHUNK, offset)
    for (const entry of chunk) {
      lines.push(line([
        berlinTime.format(new Date(entry.at)), entry.actorName, ACCESS_DEVICE_LABELS[entry.device], entry.facilityName ?? '',
        ACCESS_ACTION_LABELS[entry.action], accessSubjectText(entry), entry.detail,
      ]))
    }
    if (chunk.length < CSV_CHUNK) break
  }
  return {
    filename: `Zugriffsprotokoll-${period.from}-bis-${period.to}.csv`, body: `${CSV_BOM}${lines.join('\r\n')}\r\n`,
    total: lines.length - 1, ...period,
  }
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

/** What a change of an account did, in a few words: „Rolle Mitarbeiter → Leitung, deaktiviert, Benutzername geändert“. */
export function userChangeDetail(
  db: Db, before: { role: Role; active: boolean; employeeId: number | null; username: string } | undefined, userId: number,
): string {
  const after = db.select({ role: users.role, active: users.active, employeeId: users.employeeId, username: users.username })
    .from(users).where(eq(users.id, userId)).get()
  if (!before || !after) return ''
  return [
    before.username !== after.username ? 'Benutzername geändert' : '',
    before.role !== after.role ? `Rolle ${ROLE_LOG_LABELS[before.role]} → ${ROLE_LOG_LABELS[after.role]}` : '',
    before.active !== after.active ? (after.active ? 'aktiviert' : 'deaktiviert') : '',
    before.employeeId !== after.employeeId ? 'Mitarbeiter-Verknüpfung geändert' : '',
  ].filter(Boolean).join(', ')
}

/**
 * Runs an unlock of the tablet with a person's PIN (`unlock` checks it) and writes the attempt: a success as the person
 * (tabletPersonActor), a wrong PIN (every time: the lock caps it) or an already locked PIN (at most once a minute) as the
 * tablet („Tablet ‹Einrichtung›“) on the person whose PIN was tried. The try that locks the PIN is written by the PIN
 * check itself (logPinLock), for every way of using a PIN. Other refusals (not on the tablet's list, no PIN) write
 * nothing. `purpose` names what was unlocked. `success`: what a right PIN writes instead of „Am Tablet mit PIN
 * aufgeschlossen“, for a PIN use that unlocks nothing (the start page's „Notfallkontakte Team“).
 */
export function logPinAttempt<T>(
  db: Db, terminal: SessionUser & { facilityId: number }, employeeId: number, purpose: string, unlock: () => T, now: Date = new Date(),
  success?: AccessEvent,
): T {
  let result: T
  try {
    result = unlock()
  }
  catch (error) {
    if (error instanceof ServiceError) {
      const locked = error.statusCode === 423
      const newLock = locked && (error.details as { newLock?: boolean } | undefined)?.newLock === true
      if ((locked && !newLock) || error.code === 'pin_invalid') {
        const detail = `${purpose}, ${locked ? 'PIN gesperrt' : 'falsche PIN'}`
        logAccess(db, terminal, { action: 'access.tabletUnlockFailed', subject: employeeSubject(db, employeeId), detail, always: !locked }, now)
      }
    }
    throw error
  }
  logAccess(db, tabletPersonActor(db, terminal.facilityId, employeeId), success ?? {
    action: 'access.tabletUnlock', subject: employeeSubject(db, employeeId), detail: purpose,
  }, now)
  return result
}

/**
 * The try that just locked a person's PIN (verifyEmployeePin, whatever it was for: stamping, unlocking, signing),
 * written every time as „Tablet“ on the person: the moment of the lock stays visible.
 */
export function logPinLock(db: Db, employeeId: number, now: Date = new Date()): void {
  const tablet: AccessActor = { userId: null, name: tabletActorName(''), device: 'tablet', facilityId: null }
  logAccess(db, tablet, { action: 'access.tabletUnlockFailed', subject: employeeSubject(db, employeeId), detail: 'falsche PIN, jetzt gesperrt', always: true }, now)
}

/** The role of an account as the log names it ('' for none). */
export function accountRoleLabel(db: Db, userId: number): string {
  const row = db.select({ role: users.role }).from(users).where(eq(users.id, userId)).get()
  return row ? ROLE_LOG_LABELS[row.role] : ''
}
