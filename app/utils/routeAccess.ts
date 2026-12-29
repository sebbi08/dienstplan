// The permission type imported relative; shared values through `#shared` (the tests resolve it as Nuxt does).
import type { PermissionKey } from '../../shared/domain/permissions'
import type { TwoFactorStatus } from '../../shared/domain/loginSecurity'
import type { Role } from '../../shared/types/api'
import { handbookPageAccess } from '#shared/domain/handbookAccess'
import { PLAN_EDITOR_QUERY } from '#shared/domain/tablet'

/**
 * The printouts of Bögen the unlocked tablet opens (approved 2026-12-15): a Bogen, „Vergleichen“ and a PDF observation.
 * Every other child printout (the whole record, „Bezugserzieher“, lists …) stays the office's.
 */
export const isTabletChildPrintPath = (path: string): boolean =>
  path.startsWith('/print/children/forms/') || path.startsWith('/print/children/form-pdfs/')

/**
 * The child pages (list, record, new child …) and the Bögen's printouts; the tablet shows them only while a person has
 * unlocked it.
 */
// The info visits (/children/info-visits/…) are no child records, „Kinder übernehmen“ (/children/import) and
// „Bescheinigungen drucken“ (/children/care-fees) are for the office: never at the tablet (their routes are for accounts).
// (Compared without case: the router opens /children/IMPORT as the same page.)
export const isChildPagePath = (path: string): boolean => {
  const lower = path.toLowerCase()
  return ((path === '/children' || path.startsWith('/children/')) && !lower.startsWith('/children/info-visits')
    && lower !== '/children/import' && !lower.startsWith('/children/import/')
    && lower !== '/children/care-fees' && !lower.startsWith('/children/care-fees/'))
  || isTabletChildPrintPath(path)
}

/**
 * „Kinder heute“: the names-free numbers of the day, the one child page of a person with „Nur Kinderzahlen“ at the
 * tablet (a child page: only while unlocked, with the lock bar; no account opens it, see TABLET_ONLY).
 */
export const CHILD_COUNTS_PATH = '/children/today'

/**
 * Where the unlocked tablet goes instead of the child page `path`: a person with „Nur Kinderzahlen“ (`countsOnly`) only
 * to „Kinder heute“, everyone else never there (they have the attendance list, the numbers page is not theirs).
 * Undefined when the page may open.
 */
export function unlockedChildRedirect(path: string, countsOnly: boolean): string | undefined {
  if (countsOnly) return path === CHILD_COUNTS_PATH ? undefined : CHILD_COUNTS_PATH
  return path === CHILD_COUNTS_PATH ? '/children' : undefined
}

/**
 * The month plan's pages (/plan/<year>/<month>). At the tablet they show the released plan, or – while the person who
 * unlocked it edits the plan („Dienstplan bearbeiten“) – the editor with that person's rights; leaving them then locks.
 */
export const isPlanPagePath = (path: string): boolean => path.startsWith('/plan/')

/**
 * The plan editor's view at the tablet: a plan page opened with `?editor=1` (by „Dienstplan bearbeiten“ and the month
 * arrows there). Without it a plan page at the tablet is the „Dienstplan“ tile's read-only view, also after a reload
 * while an editing unlock is still left on the server.
 */
export const isPlanEditorView = (path: string, query: Record<string, unknown>): boolean =>
  isPlanPagePath(path) && query[PLAN_EDITOR_QUERY] === '1'

/**
 * The pages the shared tablet opens without an unlock: stamping, the general plan and its printout
 * (/print/<year>/<month>), the print templates and „Wissen“ („Dokumente“, its tabs „Vorlagen“ – the PDFs – and „Wissen“ there;
 * /templates is the old address), the team meetings, the notes and the contacts marked for the staff (no child data). No other /print page:
 * the team meetings' and the contacts' printouts are for the staff's and the managers' own devices. The tablet role is
 * not part of the permission catalog, so this stays a rule of its own.
 */
export function tabletMayOpen(path: string): boolean {
  const teamMeetings = path === '/team-meetings' || path.startsWith('/team-meetings/')
  const planPrintout = /^\/print\/\d+\/\d+$/.test(path)
  return path === '/terminal' || path === '/documents' || path === '/templates' || path === '/notes' || path === '/contacts'
    || isPlanPagePath(path) || planPrintout || teamMeetings
}

/** A prefix starting with "=" matches only that address, any other one the address and the pages below it. */
const within = (path: string, prefix: string) => (prefix.startsWith('=') ? path === prefix.slice(1) : path === prefix || path.startsWith(`${prefix}/`))

/**
 * The key a page needs, by address (first match wins), matching what the page loads from the server; a list when any of
 * its keys opens the page (each key a part of it). Pages not listed are open to every signed-in account
 * (tests/domain/routeAccess.test.ts lists every page, so a new one needs a decision); an unknown address then shows the
 * page-not-found answer.
 */
const PAGE_PERMISSIONS: readonly [prefix: string, key: PermissionKey | readonly PermissionKey[]][] = [
  // Mitarbeiter see the children only at the facility's tablet, the printouts of them nowhere with the own account (the
  // tablet opens the Bögen's printouts while unlocked, see isTabletChildPrintPath, never the other ones).
  // „Infogespräche“ (Kinder → Planung): an info visit's page, for whoever keeps them.
  ['/children/info-visits', 'visits.manage'],
  // „Kinder übernehmen“ (an Excel list): Leitung and Träger in the office, like its routes (children.manage, office only).
  ['/children/import', 'children.manage'],
  // „Bescheinigungen drucken“ (Betreuungskosten of many children): likewise.
  ['/children/care-fees', 'children.manage'],
  ['/children', 'children.ownAccount'],
  // A printed „Betreuungskosten-Bescheinigung“: Leitung and Träger (the Leitung's child pages), like the letter's routes.
  ['/print/children/care-fees', 'children.manage'],
  ['/print/children', 'children.ownAccount'],
  ['/admin/time', 'time.manage'],
  ['/admin/print/time', 'time.manage'],
  // „Bewerbungen & Hospitationen“ (visits.applicants.view, which visits.manage includes): the list on its own and an
  // applicant's page; with the staff list they are the tab of Mitarbeiter.
  ['/admin/employees/applicants', 'visits.applicants.view'],
  // Krankheitstage: a tab of Mitarbeiter (/admin/sick-days, the old address, sends there).
  ['/admin/employees/sick-days', 'employees.sickness'],
  // Unterschriften: a tab of Mitarbeitende (the requests to sign; formerly a tab of „Dokumente“, whose ?tab=signatures sends here).
  ['/admin/employees/signatures', 'signRequests.manage'],
  // Unfälle (the employees'): a tab of Mitarbeitende; the children's are a tab of Kinder (/admin/accidents, the old address, sends on).
  ['/admin/employees/accidents', 'accidents.manage'],
  // „Listen“ (/admin/employees/lists, under the rule above) and a list's printout: the right of the staff list; the
  // columns each viewer sees are decided by the server.
  ['/admin/employees', 'employees.view'],
  ['/admin/print/emergency-contacts', 'employees.view'],
  ['/admin/print/staff-lists', 'employees.view'],
  // Old addresses of former menu entries, now tabs (the pages send on to them), with the keys of their new pages.
  ['/admin/sick-days', 'employees.sickness'],
  ['/admin/print/sick-days', 'employees.sickness'],
  ['/admin/print/bem-invitation', 'employees.sickness'],
  // The old address of „Urlaubsplanung“ (the page sends on to „Kalender & Urlaub“), with the key it had.
  ['/admin/leave-planning', 'leave.overview'],
  ['/admin/print/leave-forfeit', 'leave.overview'],
  ['/admin/print/leave-list', 'leave.overview'],
  // „Kalender & Urlaub“: the tab Schließzeiten (/admin/closures, the old address, sends there), „Alle Anträge und
  // Urlaube“ (the leave overview; the page and the server check the planner) and the year calendar – for calendar.edit
  // or the leave overview, each part shown by its right (formerly „Kalender“ and „Urlaubsplanung“).
  ['/admin/calendar/closures', 'closures.manage'],
  ['/admin/calendar/leave', 'leave.overview'],
  ['/admin/calendar', ['calendar.edit', 'leave.overview']],
  ['/admin/print/calendar', 'calendar.edit'],
  ['/admin/closures', 'closures.manage'],
  ['/admin/print/early-closures', 'closures.manage'],
  // The old address of „Bögen“, now „Dokumente“ → „Vorlagen“ (the page sends on to it).
  ['/admin/forms', 'formTemplates.manage'],
  ['/admin/print/form-templates', 'formTemplates.manage'],
  ['/admin/print/forms', 'talks.manage'],
  // The old address of Mehr → „Unfälle“ (the page sends to the tabs „Unfälle“ of Kinder and Mitarbeitende).
  ['/admin/accidents', 'accidents.manage'],
  ['/admin/print/accidents', 'accidents.manage'],
  ['/admin/print/cash', 'cash.view'],
  ['/cash', 'cash.view'],
  // „Hygieneplan“ (month overview, Bereiche und Aufgaben) and its printout; ticked at the tablet's start page only.
  ['/hygiene', 'hygiene.edit'],
  ['/print/hygiene', 'hygiene.edit'],
  // „Benutzer & Rechte“: Rechte und Rollen (the Träger sets the rights of the roles) is its tab /admin/users/rights;
  // /admin/rights, the old address, sends there.
  ['/admin/users/rights', 'rights.manage'],
  ['/admin/users', 'users.manage'],
  ['/admin/rights', 'rights.manage'],
  ['/admin/settings', 'settings.facility'],
  // „Datenschutz & Löschen“: the Leitung reads her facility's staff Löschfristen there (each tab checks its own right).
  ['/admin/retention', 'settings.facility'],
  // Mehr → Zugriffsprotokoll and its printout: the Träger only (accessLog.view is never granted to anyone else).
  ['/admin/access-log', 'accessLog.view'],
  ['/admin/print/access-log', 'accessLog.view'],
  // Datenschutz & Löschen → Datenschutzhinweise: the Träger's print templates (Art. 13 DSGVO), like the tab.
  ['/admin/print/privacy', 'settings.retention'],
  // „Dokumente“: the tab „Vorlagen“ with the Bögen (formTemplates.manage) and the PDF templates (printTemplates.view:
  // managers and, read only, the categories visible to all, Mitarbeiter accounts; the tablet by tabletMayOpen), each kind
  // shown by its own right. The page shows the tabs the account may use.
  // The tab „Wissen“ (knowledge.view, every account) as well; its proof of reading („Nachweis“) only for knowledge.manage.
  // (The former tab „Unterschriften“ is a tab of Mitarbeitende now: /admin/employees/signatures.)
  ['=/documents', ['printTemplates.view', 'formTemplates.manage', 'knowledge.view']],
  ['/print/knowledge', 'knowledge.manage'],
  // The old address of the print templates (the page sends on to „Dokumente“ → „Vorlagen“).
  ['=/templates', 'printTemplates.view'],
  // The facility's notes: the switch „Notizen: lesen“ (on for every role by default, since 2026-12-03; the tablet reads
  // them by tabletMayOpen).
  ['=/notes', 'notes.view'],
  // „Kontakte“ and its printout: the switch „Kontakte: ansehen“ (on for every role by default, since 2026-12-04; the page
  // shows what the server gives: contacts.manage all, everyone else the contacts marked for the staff); the tablet opens
  // the page by tabletMayOpen, not the printout.
  ['=/contacts', 'contacts.view'],
  ['/print/contacts', 'contacts.view'],
]

/**
 * The tablet's pages that no signed-in account opens: the terminal routes answer only the tablet (the start page and
 * „Kinder heute“).
 */
const TABLET_ONLY = ['/terminal', CHILD_COUNTS_PATH]

/** The keys of which the page at `path` needs one from a signed-in account (not the tablet); empty when every account opens it. */
export function pageKeys(path: string): readonly PermissionKey[] {
  const listed = PAGE_PERMISSIONS.find(([prefix]) => within(path, prefix))
  if (!listed) return []
  return typeof listed[1] === 'string' ? [listed[1]] : listed[1]
}

/**
 * The key the page at `path` needs from a signed-in account (not the tablet); null when every account opens it. For a
 * page any of several keys opens („Dokumente“) the first; pageKeys names them all.
 */
export function pagePermission(path: string): PermissionKey | null {
  return pageKeys(path)[0] ?? null
}

/** A page only the tablet opens (its start page); every account goes to the start page instead. */
export function tabletOnlyPage(path: string): boolean {
  return TABLET_ONLY.includes(path)
}

export interface AccountViewer {
  mustChangePassword: boolean
  /** The second sign-in step: 'required' sends every page to its setup (after the password change). */
  twoFactor?: TwoFactorStatus
  can: (key: PermissionKey) => boolean
  /** For the handbook and the staff guide, which hang on the role and the linked employee (handbookPageAccess). */
  role?: Role
  employeeId?: number | null
}

/** The page of the second sign-in step (setup, Wiederherstellungs-Codes, „Auf allen anderen Geräten abmelden“). */
export const TWO_FACTOR_PATH = '/account/two-factor'

/**
 * Where a signed-in account (not the tablet) goes instead of `path`; undefined when it may open the page. A forced
 * password change comes first, then a second step that must be set up (the server refuses everything else meanwhile).
 */
export function accountRedirect(path: string, viewer: AccountViewer): string | undefined {
  if (viewer.mustChangePassword && path !== '/account/password') return '/account/password'
  if (viewer.twoFactor === 'required' && !viewer.mustChangePassword && path !== TWO_FACTOR_PATH) return TWO_FACTOR_PATH
  if (tabletOnlyPage(path)) return '/'
  // The handbook (Träger, Leitung) and the staff guide (a linked employee, Träger, Leitung) with their printouts – also
  // when the PDF route renders them with the requester's cookie.
  const handbook = handbookPageAccess(path, { role: viewer.role ?? 'observer', employeeId: viewer.employeeId ?? null })
  if (handbook !== null) return handbook ? undefined : '/'
  const keys = pageKeys(path)
  return keys.length === 0 || keys.some(key => viewer.can(key)) ? undefined : '/'
}
