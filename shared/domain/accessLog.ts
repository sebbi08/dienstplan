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
 * The same person opening or changing the same thing (same record, same object, same detail) within this many minutes
 * is written once: opening a record reloads it after every save, a document viewer fetches the file more than once.
 * Deletions, prints, exports and downloads are written every time (AccessEvent.always or an action outside
 * DEDUPED_ACTIONS).
 */
export const ACCESS_LOG_DEDUPE_MINUTES = 10

/**
 * Failed sign-ins and PIN attempts that cost an attacker nothing and are capped by no lock (an unknown user name, a
 * deactivated or already locked account, an already locked PIN) are written at most once per this many minutes for the
 * same account and reason – all unknown names count as one – so nobody can fill the disk with them. A wrong password or
 * PIN on a known account is written every time: the lock after a few tries caps it.
 */
export const ACCESS_LOG_FLOOD_MINUTES = 1

/** How many entries a page of the viewer shows; the printout takes at most ACCESS_LOG_PRINT_MAX (the Excel file all). */
export const ACCESS_LOG_PAGE_SIZE = 50
export const ACCESS_LOG_PRINT_MAX = 5000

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
  'child.open', 'child.change', 'child.create', 'child.import', 'child.print', 'child.document', 'child.form', 'child.formPdf',
  'child.accident', 'child.ifsg', 'child.note', 'child.move', 'child.delete', 'child.deleteOld', 'child.export', 'child.restrict',
  'child.bank',
  'employee.open', 'employee.change', 'employee.create', 'employee.print', 'employee.document', 'employee.delete', 'employee.deleteOld',
  'employee.export', 'employee.restrict',
  'applicant.open', 'applicant.document', 'applicant.delete', 'applicant.export',
  'list.export', 'list.childrenOverview', 'list.staffList', 'list.sickDays', 'list.accidentBook', 'list.backup', 'list.accessLog',
  'access.login', 'access.loginFailed', 'access.tabletUnlock', 'access.tabletUnlockFailed', 'access.tabletOpen', 'access.passwordChanged',
  'access.passwordReset', 'access.pin', 'access.userCreated', 'access.userChanged', 'access.rights', 'access.export',
  'access.twoFactorSetUp', 'access.twoFactorReset', 'access.recoveryLogin', 'access.recoveryCodes', 'access.signOutOthers',
  'access.backupPasswordSet', 'access.backupPasswordChanged', 'access.backupPasswordReplaced', 'access.backupPasswordChecked',
] as const
export type AccessAction = typeof ACCESS_ACTIONS[number]

export const ACCESS_ACTION_LABELS: Record<AccessAction, string> = {
  'child.open': 'Kinderakte geöffnet',
  'child.change': 'Kinderakte geändert',
  'child.create': 'Kind angelegt',
  // „Kinder übernehmen“ (server/services/childImport.ts): one entry per import; the detail says how many, no child is named.
  'child.import': 'Kinder aus einer Liste übernommen',
  'child.print': 'Aus der Kinderakte gedruckt',
  'child.document': 'Dokument geöffnet',
  'child.form': 'Bogen geöffnet',
  'child.formPdf': 'PDF-Bogen geöffnet',
  'child.accident': 'Unfallbericht geöffnet',
  // § 34 IfSG (Meldungen, Belehrung, Wiederzulassung): named neutrally, the entry outlives a case deleted early.
  'child.ifsg': 'Kinderakte: Gesundheit',
  // A confidential note of someone else, read with the record (never its text; server/api/children/[id].get.ts).
  'child.note': 'Vertrauliche Notiz gelesen',
  'child.move': 'In andere Einrichtung verschoben',
  'child.delete': 'Kind gelöscht',
  // Mehr → Datenschutz & Löschen: the old rows of a facility after their period (Anwesenheiten, Gruppenbuch); the
  // detail says which and how many – no child is named.
  'child.deleteOld': 'Alte Einträge gelöscht (Löschfrist)',
  // The Datenauskunft (Art. 15 DSGVO, server/services/dataExport.ts): the whole record as a ZIP, written every time.
  'child.export': 'Datenexport erstellt',
  // Sperrvermerk (Art. 18 DSGVO, server/services/restrictions.ts): the detail says „gesetzt“, „geändert“ or „aufgehoben“.
  'child.restrict': 'Sperrvermerk (Verarbeitung eingeschränkt)',
  // The section „Bankdaten“ opened, or (detail „IBAN angezeigt“, written every time) the full IBAN read – never a value.
  'child.bank': 'Bankdaten eines Kindes geöffnet',
  'employee.open': 'Personalakte geöffnet',
  'employee.change': 'Personalakte geändert',
  'employee.create': 'Mitarbeiter angelegt',
  'employee.print': 'Aus der Personalakte gedruckt',
  'employee.document': 'Dokument geöffnet',
  // The whole record (archive) or one kind of data after its retention period: the detail says which.
  'employee.delete': 'Personalakte gelöscht',
  // The same for Zeiterfassung of employees still there and Teamsitzungen.
  'employee.deleteOld': 'Alte Einträge gelöscht (Löschfrist)',
  'employee.export': 'Datenexport erstellt',
  'employee.restrict': 'Sperrvermerk (Verarbeitung eingeschränkt)',
  'applicant.open': 'Bewerbung geöffnet',
  'applicant.document': 'Bewerbungsunterlage geöffnet',
  'applicant.delete': 'Bewerbung gelöscht',
  'applicant.export': 'Datenexport erstellt',
  'list.export': 'Excel-Datei',
  'list.childrenOverview': 'Übersicht der Kinder',
  'list.staffList': 'Mitarbeiter-Liste',
  'list.sickDays': 'Krankheitstage (Liste)',
  'list.accidentBook': 'Unfälle (Liste)',
  'list.backup': 'Datensicherung heruntergeladen',
  'list.accessLog': 'Zugriffsprotokoll ausgegeben',
  'access.login': 'Anmeldung',
  'access.loginFailed': 'Anmeldung fehlgeschlagen',
  'access.tabletUnlock': 'Am Tablet mit PIN aufgeschlossen',
  'access.tabletUnlockFailed': 'Falsche PIN am Tablet',
  // A PIN use that unlocks nothing and shows no personal data (the start page's „Hygieneplan“); the detail names what.
  'access.tabletOpen': 'Am Tablet mit PIN geöffnet',
  'access.passwordChanged': 'Eigenes Passwort geändert',
  'access.passwordReset': 'Passwort zurückgesetzt',
  'access.pin': 'PIN geändert',
  'access.userCreated': 'Zugang angelegt',
  'access.userChanged': 'Zugang geändert',
  'access.rights': 'Rechte geändert',
  // The Datenauskunft of an account without an employee (a Träger account, an account whose employee is gone).
  'access.export': 'Datenexport erstellt',
  // „Anmeldung sicherer“ (server/services/twoFactor.ts): the second step with the authenticator app.
  'access.twoFactorSetUp': 'Zweiten Anmeldeschritt eingerichtet',
  // By the Träger, for the account named as the subject (lost phone).
  'access.twoFactorReset': 'Zweiten Anmeldeschritt zurückgesetzt',
  'access.recoveryLogin': 'Anmeldung mit Wiederherstellungs-Code',
  'access.recoveryCodes': 'Neue Wiederherstellungs-Codes erstellt',
  'access.signOutOthers': 'Auf allen anderen Geräten abgemeldet',
  // „Sicherungen verschlüsselt“ (server/services/backupEncryption.ts): the Träger's Sicherungs-Passwort, never the password.
  'access.backupPasswordSet': 'Sicherungs-Passwort festgelegt',
  'access.backupPasswordChanged': 'Sicherungs-Passwort geändert',
  'access.backupPasswordReplaced': 'Sicherungs-Passwort neu festgelegt (altes vergessen)',
  // The detail says whether it was right („stimmt“) or wrong („falsch“).
  'access.backupPasswordChecked': 'Sicherungs-Passwort geprüft',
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

/**
 * Actions written once per ACCESS_LOG_DEDUPE_MINUTES (opening and changing the same thing; never prints, exports,
 * deletions or the changes of access). A deletion or download inside one of them passes `always`.
 */
export const DEDUPED_ACTIONS: ReadonlySet<AccessAction> = new Set<AccessAction>([
  'child.open', 'child.change', 'child.document', 'child.form', 'child.formPdf', 'child.accident', 'child.ifsg', 'child.note', 'child.bank',
  'employee.open', 'employee.change', 'employee.document', 'applicant.open', 'applicant.document',
  'list.childrenOverview', 'list.staffList', 'list.sickDays', 'list.accidentBook',
])

/** Actions written at most once per ACCESS_LOG_FLOOD_MINUTES unless `always` (see there). */
export const FLOOD_ACTIONS: ReadonlySet<AccessAction> = new Set<AccessAction>(['access.loginFailed', 'access.tabletUnlockFailed'])

/**
 * The neutral word the log uses for health-related parts of a record, so that an entry does not tell which kind of case
 * there was (and the entry outlives a case deleted early): the child's § 34 IfSG reports; the employee's BEM,
 * Mutterschutz, Elternzeit and longer absences.
 */
export const CHILD_HEALTH_AREA = 'Gesundheit'
export const EMPLOYEE_HEALTH_AREA = 'Abwesenheit/Gesundheit'

/**
 * Whose data: a child record, an employee's personnel file, an account (sign-ins, rights), an applicant (Bewerbungen &
 * Hospitationen), or none in particular (a list, the backup, the settings of a role).
 */
// infoVisit: a family of an Infogespräch without a child record (only its Datenauskunft is logged).
export const ACCESS_SUBJECT_KINDS = ['child', 'employee', 'user', 'applicant', 'infoVisit', 'system'] as const
export type AccessSubjectKind = typeof ACCESS_SUBJECT_KINDS[number]

export const ACCESS_SUBJECT_LABELS: Record<AccessSubjectKind, string> = {
  child: 'Kind', employee: 'Mitarbeiter', user: 'Zugang', applicant: 'Bewerbung', infoVisit: 'Infogespräch', system: '',
}

/** How the viewer, the printout and the Excel file name an entry's subject: „Kind: Mia Sonne“. */
export function accessSubjectText(entry: { subjectKind: AccessSubjectKind; subjectLabel: string }): string {
  const kind = ACCESS_SUBJECT_LABELS[entry.subjectKind]
  return kind && entry.subjectLabel ? `${kind}: ${entry.subjectLabel}` : entry.subjectLabel
}

/** Where it happened: an own account (office, phone, home) or the facility's tablet. */
export const ACCESS_DEVICES = ['office', 'tablet'] as const
export type AccessDevice = typeof ACCESS_DEVICES[number]

export const ACCESS_DEVICE_LABELS: Record<AccessDevice, string> = { office: 'eigener Zugang', tablet: 'Tablet' }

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
