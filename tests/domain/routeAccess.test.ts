import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  accountRedirect, CHILD_COUNTS_PATH, isChildPagePath, isPlanPagePath, isTabletChildPrintPath, pageKeys, pagePermission, tabletMayOpen,
  tabletOnlyPage, unlockedChildRedirect,
} from '../../app/utils/routeAccess'
import { ROLE_DEFAULTS } from '../../shared/domain/permissions'
import { flaggedPermissions } from '../helpers/rights'
import type { Role } from '../../shared/types/api'

/**
 * Rechte und Rollen Teil 1 (RF5): where the route middleware sends every role, written down from the role-based
 * middleware before it switched to the permissions. Every page of app/pages is listed, so a new page needs a decision.
 */

const PAGES_DIR = join(process.cwd(), 'app', 'pages')
const PARAMS: Record<string, string> = { year: '2026', month: '10', area: 'roster', date: '2026-10-28' }
/** The address of every page file, with sample values for its parameters. */
const pagePaths = (readdirSync(PAGES_DIR, { recursive: true }) as string[])
  .filter(file => file.endsWith('.vue'))
  .map((file) => {
    const parts = relative(PAGES_DIR, join(PAGES_DIR, file)).split(sep).join('/').replace(/\.vue$/, '').split('/')
    const path = parts.filter(part => part !== 'index').map(part => part.replace(/^\[(\w+)\]$/, (_, name: string) => PARAMS[name] ?? '1'))
    return `/${path.join('/')}`
  })
  .filter((path, index, all) => all.indexOf(path) === index)
  .sort()

/** Pages every signed-in account opens (the login page is handled before the account rules). */
const OPEN = [
  '/', '/account/password', '/account/two-factor', '/login', '/my/accidents', '/my/calendar', '/my/emergency-contacts', '/my/leave', '/my/plan/2026/10', '/my/requirements', '/my/sign',
  '/my/talks',
  '/my/talks/1', '/plan/2026/10', '/print/2026/10', '/print/accidents/1', '/print/my-forms/1', '/print/team-meetings/1', '/team-meetings',
  '/team-meetings/1',
]
/**
 * The handbook and its printouts (Träger and Leitung) and the staff guide (a linked employee, Träger and Leitung): by
 * role, not by a right (shared/domain/handbookAccess.ts); never at the tablet. /print/handbook/1 stands for a chapter.
 */
const HANDBOOK = ['/handbook', '/print/handbook/1']
const GUIDE = '/my/guide'
/** The child pages and their printouts: Leitung and Träger with their own account, a Mitarbeiter only at the tablet. */
const CHILDREN = [
  '/children', '/children/1', '/children/new', '/print/children/accidents/1', '/print/children/attendance-month/2026/10',
  '/print/children/attendance/2026-10-28', '/print/children/birthdays', '/print/children/documents',
  '/print/children/form-pdfs/1', '/print/children/forms/1', '/print/children/forms/compare/1/1', '/print/children/ifsg-declaration/1', '/print/children/ifsg-notice/1', '/print/children/ifsg/2026',
  '/print/children/occupancy/2026',
  '/print/children/key-educators', '/print/children/move/1', '/print/children/overview/1', '/print/children/planned', '/print/children/record/1', '/print/children/school-children', '/print/children/school-districts',
  '/print/children/staffing/2026/10', '/print/children/week/1/1',
]
/** The office pages: Leitung and Träger only. */
const OFFICE = [
  '/admin/accidents', '/admin/calendar', '/admin/calendar/closures', '/admin/calendar/leave', '/admin/closures', '/admin/employees', '/admin/employees/sick-days', '/admin/employees/1', '/admin/employees/applicants',
  // The tabs „Unterschriften“ and „Unfälle“ of Mitarbeitende.
  '/admin/employees/signatures', '/admin/employees/accidents',
  // „Listen“ of Mitarbeitende: the lists, one opened, its printout.
  '/admin/employees/lists', '/admin/employees/lists/1', '/admin/print/staff-lists/1',
  '/admin/employees/applicants/1', '/children/info-visits/1', '/admin/forms',
  // „Kinder übernehmen“ from an Excel list (children.manage; never at the tablet, also not unlocked).
  '/children/import',
  // „Bescheinigungen drucken“ and its common print page (children.manage, office).
  '/children/care-fees', '/print/children/care-fees/batch',
  '/admin/leave-planning', '/admin/print/accidents/2026', '/admin/print/bem-invitation/1', '/admin/print/calendar/2026', '/admin/print/cash/1/2026/10', '/admin/print/early-closures/2026',
  '/admin/print/leave-forfeit/2026', '/admin/print/leave-list/2026/1',
  '/admin/print/emergency-contacts', '/admin/print/form-templates/1', '/admin/print/forms/1', '/admin/print/forms/compare/1/1',
  '/admin/print/sick-days/2026', '/admin/print/time/1/2026/10', '/admin/settings', '/admin/settings/groups/1',
  '/admin/settings/roster', '/admin/settings/roster/week-templates/1', '/admin/sick-days', '/admin/time', '/admin/users', '/cash', '/cash/1/2026/10',
  // The proof of reading of an entry of „Wissen“ (knowledge.manage).
  '/print/knowledge/1',
  // „Hygieneplan“ and its printout (hygiene.edit; ticked at the tablet's start page only).
  '/hygiene', '/print/hygiene/2026/10',
  // A printed „Betreuungskosten-Bescheinigung“ (children.manage: the Leitung's child pages, not the Gruppenleitung's).
  '/print/children/care-fees/1',
]
/** The tablet's start page: the terminal routes answer only the tablet, so every account goes to the start page. */
const TABLET_ONLY = '/terminal'
/** „Kinder heute“: a child page of the tablet (for a person with „Nur Kinderzahlen“); no account opens it. */
const COUNTS_TODAY = '/children/today'
/** The print templates: everyone who may read them (Leitung, Träger, Mitarbeiter read only) and the tablet. */
const TEMPLATES = '/templates'
/** „Dokumente“: the tab „Vorlagen“ (formTemplates.manage for the Bögen, printTemplates.view for the PDFs), either key opens it; the tablet too. */
const DOCUMENTS = '/documents'
/** The Träger's page for deleting after the retention periods. */
const RETENTION = '/admin/retention'
/** Mehr → Zugriffsprotokoll and its printout: the Träger only (accessLog.view, fixed at the Träger). */
const ACCESS_LOG = ['/admin/access-log', '/admin/print/access-log']
/** The Träger's privacy printouts (Datenschutz & Löschen → Datenschutzhinweise: the Art. 13 templates): settings.retention. */
const PRIVACY_PRINTS = ['/admin/print/privacy/1']
/** Rechte und Rollen: the Träger's page for the rights of the roles (a tab of „Benutzer & Rechte“; the old address sends there). */
const RIGHTS = ['/admin/rights', '/admin/users/rights']
/** The facility's notes: every account (the key is in every role's defaults) and the tablet. */
const NOTES = '/notes'
/** „Kontakte“ and its printout: every account (the key is in every role's defaults); the tablet the page, not the printout. */
const CONTACTS = ['/contacts', '/print/contacts/1']

function viewerOf(role: Role, options: { canEditChildren?: boolean, mustChangePassword?: boolean } = {}) {
  const permissions = flaggedPermissions(role, { canEditChildren: options.canEditChildren })
  return { role, mustChangePassword: options.mustChangePassword ?? false, can: (key: Parameters<typeof permissions.has>[0]) => permissions.has(key) }
}

describe('route access per role (unchanged by the permissions)', () => {
  it('lists every page', () => {
    expect(pagePaths).toEqual([...OPEN, ...CHILDREN, ...OFFICE, TEMPLATES, DOCUMENTS, NOTES, ...CONTACTS, RETENTION, ...ACCESS_LOG, ...PRIVACY_PRINTS, ...RIGHTS, ...HANDBOOK, GUIDE, TABLET_ONLY, COUNTS_TODAY].sort())
  })

  it('lets the Träger open every page but the tablet\'s start page', () => {
    const provider = viewerOf('provider')
    for (const path of pagePaths.filter(path => path !== TABLET_ONLY && path !== COUNTS_TODAY)) expect(accountRedirect(path, provider), path).toBeUndefined()
  })

  it('sends every account from the tablet\'s start page to the start page (its routes answer only the tablet)', () => {
    for (const role of ['provider', 'admin', 'group_lead', 'observer'] as const) {
      for (const path of [TABLET_ONLY, COUNTS_TODAY]) expect(accountRedirect(path, viewerOf(role)), `${role} ${path}`).toBe('/')
    }
    expect(tabletOnlyPage(TABLET_ONLY)).toBe(true)
    expect(pagePaths.filter(tabletOnlyPage)).toEqual([COUNTS_TODAY, TABLET_ONLY])
  })

  it('lets the Leitung open every page but Rechte und Rollen („Datenschutz & Löschen“ read-only: her staff Löschfristen)', () => {
    const leitung = viewerOf('admin')
    for (const path of [...OPEN, ...CHILDREN, ...OFFICE, TEMPLATES, DOCUMENTS, NOTES, ...CONTACTS, ...HANDBOOK, GUIDE]) expect(accountRedirect(path, leitung), path).toBeUndefined()
    // „Datenschutz & Löschen“: only the tab „Fristen“ for her (each tab checks its own right, the server every request).
    expect(accountRedirect(RETENTION, leitung)).toBeUndefined()
    expect(accountRedirect(RETENTION, viewerOf('observer'))).toBe('/')
    // Rechte und Rollen: only the Träger sets the rights.
    for (const path of RIGHTS) expect(accountRedirect(path, leitung), path).toBe('/')
    // The Zugriffsprotokoll: only the Träger, never the Leitung.
    for (const path of ACCESS_LOG) expect(accountRedirect(path, leitung), path).toBe('/')
    // The privacy templates: the Träger's, like the tab „Datenschutzhinweise“.
    for (const path of PRIVACY_PRINTS) expect(accountRedirect(path, leitung), path).toBe('/')
  })

  it('sends a Mitarbeiter from the child and office pages to the start page, with or without the child flag', () => {
    for (const viewer of [viewerOf('observer'), viewerOf('observer', { canEditChildren: true })]) {
      for (const path of [...OPEN, NOTES, ...CONTACTS]) expect(accountRedirect(path, viewer), path).toBeUndefined()
      for (const path of [...CHILDREN, ...OFFICE, RETENTION, ...ACCESS_LOG, ...PRIVACY_PRINTS, ...RIGHTS, ...HANDBOOK, TABLET_ONLY, COUNTS_TODAY]) expect(accountRedirect(path, viewer), path).toBe('/')
    }
  })

  it('lets a Gruppenleitung open the child pages with its own account, but no office page', () => {
    const lead = viewerOf('group_lead')
    for (const path of [...OPEN, ...CHILDREN, TEMPLATES, DOCUMENTS, NOTES, ...CONTACTS]) expect(accountRedirect(path, lead), path).toBeUndefined()
    for (const path of [...OFFICE, RETENTION, ...ACCESS_LOG, ...PRIVACY_PRINTS, ...RIGHTS, ...HANDBOOK, TABLET_ONLY, COUNTS_TODAY]) expect(accountRedirect(path, lead), path).toBe('/')
  })

  it('opens the handbook to Träger and Leitung only, the staff guide to a linked employee too, neither to the tablet', () => {
    const withEmployee = (role: Role, employeeId: number | null) => ({ ...viewerOf(role), employeeId })
    const chapters = ['/handbook', '/print/handbook/alle', '/print/handbook/kinder', '/print/handbook/erste-schritte']
    const guide = ['/my/guide', '/print/handbook/mitarbeitende']
    for (const role of ['provider', 'admin'] as const) {
      for (const path of [...chapters, ...guide]) expect(accountRedirect(path, withEmployee(role, null)), `${role} ${path}`).toBeUndefined()
    }
    for (const role of ['group_lead', 'observer'] as const) {
      for (const path of chapters) expect(accountRedirect(path, withEmployee(role, 4)), `${role} ${path}`).toBe('/')
      for (const path of guide) {
        expect(accountRedirect(path, withEmployee(role, 4)), `${role} ${path}`).toBeUndefined()
        expect(accountRedirect(path, withEmployee(role, null)), `${role} ${path} without employee`).toBe('/')
      }
    }
    // Every spelling the router opens as the same page (case, trailing or repeated slashes, escapes) counts the same.
    const spellings = ['/Handbook', '/handbook/', '/HANDBOOK//', '/print/handbook/alle/', '/print/Handbook/alle', '/print//handbook/ALLE',
      '/%68andbook', '/handbook?x=1', '/handbook#dienstplan']
    for (const path of spellings) {
      expect(accountRedirect(path, withEmployee('observer', 4)), path).toBe('/')
      expect(accountRedirect(path, withEmployee('group_lead', 4)), path).toBe('/')
      expect(accountRedirect(path, withEmployee('admin', null)), path).toBeUndefined()
    }
    for (const path of ['/my/guide/', '/MY/Guide', '/print/handbook/Mitarbeitende/']) {
      expect(accountRedirect(path, withEmployee('observer', null)), path).toBe('/')
      expect(accountRedirect(path, withEmployee('observer', 4)), path).toBeUndefined()
    }
    // Without role and employee (an old caller) nothing of it opens; the tablet never (its own rule).
    expect(accountRedirect('/handbook', { mustChangePassword: false, can: () => true })).toBe('/')
    for (const path of [...chapters, ...guide]) expect(tabletMayOpen(path), path).toBe(false)
    expect(pageKeys('/handbook')).toEqual([])
  })

  it('lets a Mitarbeiter open the print templates (read only) and the notes, but no account without the key', () => {
    expect(accountRedirect(TEMPLATES, viewerOf('observer'))).toBeUndefined()
    expect(accountRedirect(TEMPLATES, { mustChangePassword: false, can: () => false })).toBe('/')
    expect(accountRedirect(NOTES, { mustChangePassword: false, can: () => false })).toBe('/')
  })

  it('opens „Dokumente“ with any of its keys (tab „Vorlagen“ by either kind or „Wissen“), and to no account without one', () => {
    expect(accountRedirect(DOCUMENTS, viewerOf('observer'))).toBeUndefined()
    expect(accountRedirect(DOCUMENTS, { mustChangePassword: false, can: key => key === 'printTemplates.view' })).toBeUndefined()
    expect(accountRedirect(DOCUMENTS, { mustChangePassword: false, can: key => key === 'formTemplates.manage' })).toBeUndefined()
    expect(accountRedirect(DOCUMENTS, { mustChangePassword: false, can: key => key === 'knowledge.view' })).toBeUndefined()
    expect(accountRedirect(DOCUMENTS, { mustChangePassword: false, can: () => false })).toBe('/')
    // „Unterschriften“ is a tab of Mitarbeitende now: its key alone no longer opens „Dokumente“, it opens that tab.
    expect(accountRedirect(DOCUMENTS, { mustChangePassword: false, can: key => key === 'signRequests.manage' })).toBe('/')
    expect(pageKeys(DOCUMENTS)).toEqual(['printTemplates.view', 'formTemplates.manage', 'knowledge.view'])
    expect(pageKeys('/admin/employees/signatures')).toEqual(['signRequests.manage'])
    // „Unfälle“: the employees' tab and the old address need the key of the overview.
    expect(pageKeys('/admin/employees/accidents')).toEqual(['accidents.manage'])
    expect(pageKeys('/admin/accidents')).toEqual(['accidents.manage'])
    expect(pageKeys('/notes')).toEqual(['notes.view'])
    // Infogespräche (Kinder → Planung) and Bewerbungen & Hospitationen (Mitarbeiter): their own keys, never the tablet.
    expect(pageKeys('/children/info-visits/1')).toEqual(['visits.manage'])
    expect(pageKeys('/admin/employees/applicants')).toEqual(['visits.applicants.view'])
    expect(pageKeys('/admin/employees/applicants/1')).toEqual(['visits.applicants.view'])
    expect(isChildPagePath('/children/info-visits/1')).toBe(false)
    expect(tabletMayOpen('/children/info-visits/1')).toBe(false)
    // „Kinder übernehmen“: the Leitung's right, an office page – never a child page of the (unlocked) tablet.
    expect(pageKeys('/children/import')).toEqual(['children.manage'])
    expect(isChildPagePath('/children/import')).toBe(false)
    expect(isChildPagePath('/children/IMPORT')).toBe(false)
    expect(tabletMayOpen('/children/import')).toBe(false)
    expect(accountRedirect('/children/import', viewerOf('group_lead'))).toBe('/')
    // „Bescheinigungen drucken“: likewise.
    expect(pageKeys('/children/care-fees')).toEqual(['children.manage'])
    expect(isChildPagePath('/children/care-fees')).toBe(false)
    expect(tabletMayOpen('/children/care-fees')).toBe(false)
    expect(accountRedirect('/print/children/care-fees/batch', viewerOf('group_lead'))).toBe('/')
    expect(pageKeys('/')).toEqual([])
  })

  it('sends everyone who must change the password to that page first', () => {
    for (const role of ['provider', 'admin', 'group_lead', 'observer'] as const) {
      const viewer = viewerOf(role, { mustChangePassword: true })
      expect(accountRedirect('/account/password', viewer)).toBeUndefined()
      for (const path of pagePaths.filter(path => path !== '/account/password')) {
        expect(accountRedirect(path, viewer), path).toBe('/account/password')
      }
    }
  })

  it('then sends an account whose second sign-in step must be set up to its setup, and only there', () => {
    for (const role of ['provider', 'admin', 'group_lead', 'observer'] as const) {
      const viewer = { ...viewerOf(role), twoFactor: 'required' as const }
      expect(accountRedirect('/account/two-factor', viewer)).toBeUndefined()
      for (const path of pagePaths.filter(path => path !== '/account/two-factor')) {
        expect(accountRedirect(path, viewer), path).toBe('/account/two-factor')
      }
      // The password change comes first.
      expect(accountRedirect('/account/two-factor', { ...viewer, mustChangePassword: true })).toBe('/account/password')
      // In the transition period ('due') and once set up nothing is redirected.
      expect(accountRedirect('/', { ...viewerOf(role), twoFactor: 'due' })).toBeUndefined()
      expect(accountRedirect('/', { ...viewerOf(role), twoFactor: 'on' })).toBeUndefined()
    }
  })

  it('needs no fallback key for unknown office addresses: every page is listed, an unknown one is not found', () => {
    // Before, the rest of /admin needed settings.facility, which a Mitarbeiter can be granted on its own.
    expect(pagePermission('/admin')).toBeNull()
    expect(pagePermission('/admin/unknown')).toBeNull()
    for (const path of OFFICE) expect(pagePermission(path), path).not.toBeNull()
    expect(accountRedirect('/cash/9', viewerOf('observer'))).toBe('/')
  })

  it('lets the tablet open stamping, the plan and its printout, the print templates, the team meetings and the notes, the child pages by unlock', () => {
    const tablet = ['/contacts', '/documents', '/notes', '/plan/2026/10', '/print/2026/10', '/team-meetings', '/team-meetings/1', '/templates', '/terminal']
    expect(pagePaths.filter(tabletMayOpen)).toEqual(tablet)
    // The Bögen's printouts (a Bogen, „Vergleichen“, a PDF observation) count as child pages: only while unlocked.
    expect(pagePaths.filter(isChildPagePath)).toEqual([
      '/children', '/children/1', '/children/new', COUNTS_TODAY,
      '/print/children/form-pdfs/1', '/print/children/forms/1', '/print/children/forms/compare/1/1',
    ])
    expect(pagePaths.filter(isTabletChildPrintPath)).toEqual(['/print/children/form-pdfs/1', '/print/children/forms/1', '/print/children/forms/compare/1/1'])
    // Every other child printout stays the office's: the whole record and „Bezugserzieher“ above all.
    for (const path of ['/print/children/record/1', '/print/children/key-educators', '/print/children/overview/1', '/print/children/documents']) {
      expect(isChildPagePath(path), path).toBe(false)
      expect(tabletMayOpen(path), path).toBe(false)
    }
    expect(CHILD_COUNTS_PATH).toBe(COUNTS_TODAY)
    // The month plan, where „Dienstplan bearbeiten“ runs with the unlock (not its printout, not „Mein Dienstplan“).
    expect(pagePaths.filter(isPlanPagePath)).toEqual(['/plan/2026/10'])
  })

  it('keeps a person with „Nur Kinderzahlen“ to „Kinder heute“ at the unlocked tablet, and everyone else away from it', () => {
    for (const path of ['/children', '/children/1', '/children/new']) {
      expect(unlockedChildRedirect(path, true), path).toBe(COUNTS_TODAY)
      expect(unlockedChildRedirect(path, false), path).toBeUndefined()
    }
    expect(unlockedChildRedirect(COUNTS_TODAY, true)).toBeUndefined()
    expect(unlockedChildRedirect(COUNTS_TODAY, false)).toBe('/children')
  })
})

describe('pagePermission', () => {
  it('names a key of the Leitung defaults for every child and office page, none for the open pages', () => {
    for (const path of OPEN) expect(pagePermission(path), path).toBeNull()
    for (const path of [...CHILDREN, ...OFFICE]) {
      const key = pagePermission(path)
      expect(ROLE_DEFAULTS.admin, path).toContain(key)
      expect(ROLE_DEFAULTS.observer, path).not.toContain(key)
    }
    expect(pagePermission(RETENTION)).toBe('settings.facility')
    for (const path of RIGHTS) expect(pagePermission(path), path).toBe('rights.manage')
    // The tabs that were menu entries keep the keys of their old pages.
    expect(pagePermission('/admin/calendar/closures')).toBe('closures.manage')
    expect(pagePermission('/admin/employees/sick-days')).toBe('employees.sickness')
    expect(pagePermission('/admin/users')).toBe('users.manage')
    expect(pagePermission(TEMPLATES)).toBe('printTemplates.view')
    expect(ROLE_DEFAULTS.observer).toContain('printTemplates.view')
    expect(pagePermission(NOTES)).toBe('notes.view')
    for (const role of ['admin', 'observer'] as const) expect(ROLE_DEFAULTS[role], role).toContain('notes.view')
    for (const path of CONTACTS) expect(pageKeys(path), path).toEqual(['contacts.view'])
    for (const role of ['admin', 'observer'] as const) expect(ROLE_DEFAULTS[role], role).toContain('contacts.view')
  })
})
