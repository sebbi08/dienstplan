import type { Role } from '../types/api'
import type { EmployeeDocumentFolder } from './personnel'

/**
 * „Zugriffsprotokoll“ (DSGVO Art. 5 Abs. 2, 32, 33): who opened, changed, printed, exported or deleted which child record
 * or personnel file, and the changes of access (sign-ins, passwords, PINs, rights). Only who, when, at which device and
 * whose record – never what the record holds. Written by server/services/accessLog.ts, read only by the Träger
 * (accessLog.view, fixed at the Träger), never changed; deleted automatically after ACCESS_LOG_RETENTION_MONTHS.
 */

/** Entries older than this many months are deleted by the daily run. */
export const ACCESS_LOG_RETENTION_MONTHS = 12

/**
 * The same person doing the same thing to the same record (same document, same detail) within this many minutes is
 * written once: opening a record reloads it after every save, a document viewer fetches the file more than once.
 */
export const ACCESS_LOG_DEDUPE_MINUTES = 10

/** How many entries a page of the viewer shows; the printout and the Excel file take at most ACCESS_LOG_EXPORT_MAX. */
export const ACCESS_LOG_PAGE_SIZE = 50
export const ACCESS_LOG_EXPORT_MAX = 5000

/** The parts of the log, as the viewer's filter „Art“ groups them. */
export const ACCESS_GROUPS = ['children', 'employees', 'lists', 'access'] as const
export type AccessGroup = typeof ACCESS_GROUPS[number]

export const ACCESS_GROUP_LABELS: Record<AccessGroup, string> = {
  children: 'Kinderakten',
  employees: 'Personalakten',
  lists: 'Listen & Ausgaben',
  access: 'Zugang',
}

/** What was done; each belongs to one group (ACCESS_ACTION_GROUP) and is named by ACCESS_ACTION_LABELS. */
export const ACCESS_ACTIONS = [
  'child.open', 'child.change', 'child.create', 'child.print', 'child.document', 'child.form', 'child.formPdf',
  'child.accident', 'child.ifsg', 'child.move', 'child.delete',
  'employee.open', 'employee.change', 'employee.document', 'employee.delete', 'applicant.delete',
  'list.export', 'list.childrenOverview', 'list.staffList', 'list.backup', 'list.accessLog',
  'access.login', 'access.loginFailed', 'access.tabletUnlock', 'access.tabletUnlockFailed', 'access.passwordChanged',
  'access.passwordReset', 'access.pin', 'access.userCreated', 'access.userChanged', 'access.rights',
] as const
export type AccessAction = typeof ACCESS_ACTIONS[number]

export const ACCESS_ACTION_LABELS: Record<AccessAction, string> = {
  'child.open': 'Kinderakte geöffnet',
  'child.change': 'Kinderakte geändert',
  'child.create': 'Kind angelegt',
  'child.print': 'Kinderakte gedruckt',
  'child.document': 'Dokument geöffnet',
  'child.form': 'Bogen geöffnet',
  'child.formPdf': 'PDF-Bogen geöffnet',
  'child.accident': 'Unfallbericht geöffnet',
  'child.ifsg': 'Meldung nach § 34 IfSG',
  'child.move': 'In andere Einrichtung verschoben',
  'child.delete': 'Kind gelöscht',
  'employee.open': 'Personalakte geöffnet',
  'employee.change': 'Personalakte geändert',
  'employee.document': 'Dokument geöffnet',
  'employee.delete': 'Endgültig gelöscht',
  'applicant.delete': 'Bewerbung gelöscht',
  'list.export': 'Excel-Datei',
  'list.childrenOverview': 'Übersicht der Kinder',
  'list.staffList': 'Mitarbeiter-Liste',
  'list.backup': 'Datensicherung heruntergeladen',
  'list.accessLog': 'Zugriffsprotokoll ausgegeben',
  'access.login': 'Anmeldung',
  'access.loginFailed': 'Anmeldung fehlgeschlagen',
  'access.tabletUnlock': 'Am Tablet mit PIN aufgeschlossen',
  'access.tabletUnlockFailed': 'Falsche PIN am Tablet',
  'access.passwordChanged': 'Eigenes Passwort geändert',
  'access.passwordReset': 'Passwort zurückgesetzt',
  'access.pin': 'PIN geändert',
  'access.userCreated': 'Zugang angelegt',
  'access.userChanged': 'Zugang geändert',
  'access.rights': 'Rechte geändert',
}

export function accessActionGroup(action: AccessAction): AccessGroup {
  const prefix = action.slice(0, action.indexOf('.'))
  if (prefix === 'child') return 'children'
  if (prefix === 'employee' || prefix === 'applicant') return 'employees'
  if (prefix === 'list') return 'lists'
  return 'access'
}

/** The actions of a group, for the filter „Art“. */
export function accessGroupActions(group: AccessGroup): AccessAction[] {
  return ACCESS_ACTIONS.filter(action => accessActionGroup(action) === group)
}

/** Actions written once per ACCESS_LOG_DEDUPE_MINUTES (opening and changing; never prints, exports, deletions, access). */
export const DEDUPED_ACTIONS: ReadonlySet<AccessAction> = new Set<AccessAction>([
  'child.open', 'child.change', 'child.document', 'child.form', 'child.formPdf', 'child.accident', 'child.ifsg',
  'employee.open', 'employee.change', 'employee.document', 'list.childrenOverview', 'list.staffList',
])

/**
 * Whose data: a child record, an employee's personnel file, an account (sign-ins, rights), an applicant (Bewerbungen &
 * Hospitationen), or none in particular (a list, the backup, the settings of a role).
 */
export const ACCESS_SUBJECT_KINDS = ['child', 'employee', 'user', 'applicant', 'system'] as const
export type AccessSubjectKind = typeof ACCESS_SUBJECT_KINDS[number]

export const ACCESS_SUBJECT_LABELS: Record<AccessSubjectKind, string> = {
  child: 'Kind', employee: 'Mitarbeiter', user: 'Zugang', applicant: 'Bewerbung', system: '',
}

/** Where it happened: an own account (office, phone, home) or the facility's tablet. */
export const ACCESS_DEVICES = ['office', 'tablet'] as const
export type AccessDevice = typeof ACCESS_DEVICES[number]

export const ACCESS_DEVICE_LABELS: Record<AccessDevice, string> = { office: 'eigener Zugang', tablet: 'Tablet' }

/** The actor of entries the app writes by itself (the daily run). */
export const SYSTEM_ACTOR = 'System'
/** A sign-in with a user name no account has: the typed name is never stored. */
export const UNKNOWN_USERNAME = 'unbekannter Benutzername'
/** The tablet without a person who unlocked it: „Tablet ‹Einrichtung›“. */
export const tabletActorName = (facilityName: string) => `Tablet ${facilityName}`.trim()

/** How the log names a role (as the Benutzer page does). */
export const ROLE_LOG_LABELS: Record<Role, string> = {
  provider: 'Träger', admin: 'Leitung', group_lead: 'Gruppenleitung', observer: 'Mitarbeiter', terminal: 'Stempel-Tablet',
}

/** How the log names a folder of the personnel file (the document's title is never logged). */
export const FOLDER_LOG_LABELS: Record<EmployeeDocumentFolder, string> = {
  contract: 'Vertrag und Nachträge', application: 'Bewerbung', required: 'Pflichtdokumente',
  qualifications: 'Qualifikationen und Fortbildungen', correspondence: 'Korrespondenz',
  measures: 'Arbeitsrechtliche Maßnahmen', salary: 'Gehalt',
}
