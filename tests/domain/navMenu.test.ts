import { describe, expect, it } from 'vitest'
import { isEntryActive, isGroupActive, navLabelWithCount, navMenu, type NavViewer } from '../../app/utils/navMenu'
import { effectivePermissions } from '../../shared/domain/permissionBundles'
import { flaggedPermissions } from '../helpers/rights'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { Role } from '../../shared/types/api'

/** The role with its default permissions (no per-person flags). */
function as(role: Role): Pick<NavViewer, 'role' | 'can'> {
  const permissions = effectivePermissions({ role })
  return { role, can: key => permissions.has(key) }
}
const base: NavViewer = { ...as('admin'), employeeId: null, isPlanner: false, openCount: 0, unread: 0, today: { year: 2026, month: 10 } }
const labels = (entries: { label: string }[]) => entries.map(entry => entry.label)

describe('navMenu', () => {
  it('shows a manager without employee the main entries with „Dokumente“ and a smaller "Mehr", no "Meins"', () => {
    const menu = navMenu(base)
    expect(labels(menu.main)).toEqual(['Dienstplan', 'Zeiterfassung', 'Mitarbeitende', 'Kinder', 'Kalender & Urlaub', 'Teamsitzungen', 'Notizen', 'Dokumente'])
    expect(menu.main[0]!.to).toBe('/plan/2026/10')
    expect(menu.main[4]!.to).toBe('/admin/calendar')
    expect(menu.main[5]!.to).toBe('/team-meetings')
    expect(menu.main[7]!.to).toBe('/documents')
    // Schließzeiten and the leave planning (Kalender & Urlaub), Krankheitstage and Unfälle (Mitarbeitende, Kinder) and Rechte (Benutzer & Rechte) are tabs
    // now; Kasse and the Hygieneplan's month are monthly work.
    expect(labels(menu.more)).toEqual(['Kontakte', 'Kasse', 'Hygieneplan', 'Benutzer & Rechte', 'Einstellungen'])
    expect(menu.more.map(entry => entry.to)).toEqual(['/contacts', '/cash', '/hygiene', '/admin/users', '/admin/settings'])
    expect(menu.mine).toEqual([])
    expect(menu.mineCount).toBe(0)
  })

  it('gives a manager linked to an employee "Meins" with the unread count', () => {
    const menu = navMenu({ ...base, ...as('provider'), employeeId: 7, unread: 2 })
    expect(labels(menu.mine)).toEqual(['Mein Dienstplan (2)', 'Zu unterschreiben', 'Mein Urlaub', 'Meine Pflichttermine', 'Meine Notfallkontakte', 'Meine Gespräche', 'Meine Unfälle'])
    expect(menu.mine.map(entry => entry.to)).toEqual(['/my/plan/2026/10', '/my/sign', '/my/leave', '/my/requirements', '/my/emergency-contacts', '/my/talks', '/my/accidents'])
    expect(menu.mineCount).toBe(2)
    expect(labels(menu.main)).not.toContain('Mein Dienstplan (2)')
  })

  it('adds „Datenschutz & Löschen“ under "Mehr" for the Träger only; „Benutzer & Rechte“ holds the rights as a tab', () => {
    const provider = navMenu({ ...base, ...as('provider') })
    expect(labels(provider.more)).toEqual(['Kontakte', 'Kasse', 'Hygieneplan', 'Benutzer & Rechte', 'Einstellungen', 'Datenschutz & Löschen', 'Zugriffsprotokoll'])
    expect(provider.more[3]!.to).toBe('/admin/users')
    expect(provider.more[5]!.to).toBe('/admin/retention')
    expect(labels(navMenu(base).more)).not.toContain('Datenschutz & Löschen')
    // Mehr → Zugriffsprotokoll: the Träger's alone (accessLog.view, never granted).
    expect(provider.more[6]!.to).toBe('/admin/access-log')
    expect(labels(navMenu(base).more)).not.toContain('Zugriffsprotokoll')
    // Only the rights (no account management): the entry opens their tab.
    const rightsOnly = navMenu({ ...base, can: key => key === 'rights.manage' || key === 'settings.facility' })
    expect(rightsOnly.more.find(entry => entry.label === 'Benutzer & Rechte')).toEqual({ label: 'Benutzer & Rechte', to: '/admin/users/rights', match: '/admin/users' })
    expect(labels(navMenu({ ...base, can: key => key !== 'users.manage' && key !== 'rights.manage' && base.can(key) }).more)).not.toContain('Benutzer & Rechte')
  })

  it('keeps „Schließzeiten“ under „Mehr“ only for an account with closures.manage but no „Kalender & Urlaub“ (the tab sits there)', () => {
    const neither = navMenu({ ...base, can: key => key !== 'calendar.edit' && key !== 'leave.overview' && base.can(key) })
    expect(neither.more[0]).toEqual({ label: 'Schließzeiten', to: '/admin/calendar/closures', match: '/admin/calendar/closures' })
    expect(labels(neither.main)).toContain('Kalender')
    expect(neither.main.find(entry => entry.label === 'Kalender')!.to).toBe('/my/calendar')
    expect(labels(navMenu(base).more)).not.toContain('Schließzeiten')
    // With the leave overview alone the entry „Kalender & Urlaub“ holds the tab.
    const overviewOnly = navMenu({ ...base, can: key => key !== 'calendar.edit' && base.can(key) })
    expect(labels(overviewOnly.more)).not.toContain('Schließzeiten')
    expect(overviewOnly.main.find(entry => entry.label === 'Kalender & Urlaub')!.to).toBe('/admin/calendar')
  })

  it('replaces „Kalender“ and „Urlaubsplanung“ by one entry „Kalender & Urlaub“, with the open requests for a planner', () => {
    const menu = navMenu({ ...base, employeeId: 3, isPlanner: true, openCount: 4, unread: 1 })
    expect(labels(menu.main)).toEqual(['Dienstplan', 'Zeiterfassung', 'Mitarbeitende', 'Kinder', 'Kalender & Urlaub (4)', 'Teamsitzungen', 'Notizen', 'Dokumente'])
    expect(menu.main[4]).toEqual({ label: 'Kalender & Urlaub (4)', to: '/admin/calendar', match: '/admin/calendar' })
    expect(navMenu({ ...base, isPlanner: true }).main[4]!.label).toBe('Kalender & Urlaub')
    for (const menuOf of [menu, navMenu(base)]) {
      expect(labels([...menuOf.main, ...menuOf.more, ...menuOf.mine]).filter(label => /Urlaubsplanung|^Kalender$/.test(label))).toEqual([])
    }
  })

  it('ignores open requests for someone who is no planner', () => {
    const menu = navMenu({ ...base, openCount: 4 })
    expect(labels(menu.main)).toContain('Kalender & Urlaub')
    expect(labels(menu.main)).not.toContain('Kalender & Urlaub (4)')
  })

  it('shows „Kalender & Urlaub“ for calendar.edit or the leave overview (the notice on remaining leave), else the own calendar', () => {
    const entryOf = (can: (key: PermissionKey) => boolean) => navMenu({ ...base, can }).main.find(entry => entry.label.startsWith('Kalender'))
    expect(entryOf(key => key !== 'calendar.edit' && base.can(key))).toEqual({ label: 'Kalender & Urlaub', to: '/admin/calendar', match: '/admin/calendar' })
    expect(entryOf(key => key !== 'leave.overview' && base.can(key))).toEqual({ label: 'Kalender & Urlaub', to: '/admin/calendar', match: '/admin/calendar' })
    expect(entryOf(key => key !== 'leave.overview' && key !== 'calendar.edit' && base.can(key)))
      .toEqual({ label: 'Kalender', to: '/my/calendar', match: '/my/calendar' })
  })

  it('gives a Mitarbeiter „Mein Dienstplan“, the plan, the calendar, „Teamsitzungen“ and „Notizen“, the own lists and „Dokumente“ under „Meins“', () => {
    const menu = navMenu({ ...base, ...as('observer'), employeeId: 9, unread: 3 })
    expect(labels(menu.main)).toEqual(['Mein Dienstplan (3)', 'Dienstplan', 'Kalender', 'Teamsitzungen', 'Notizen'])
    expect(menu.main.map(entry => entry.to)).toEqual(['/my/plan/2026/10', '/plan/2026/10', '/my/calendar', '/team-meetings', '/notes'])
    expect(labels(menu.mine)).toEqual(['Zu unterschreiben', 'Mein Urlaub', 'Meine Pflichttermine', 'Meine Notfallkontakte', 'Meine Gespräche', 'Meine Unfälle', 'Dokumente'])
    expect(menu.mine.map(entry => entry.to)).toEqual(['/my/sign', '/my/leave', '/my/requirements', '/my/emergency-contacts', '/my/talks', '/my/accidents', '/documents'])
    expect(menu.more).toEqual([])
    // The unread count stands on „Mein Dienstplan“ in the row, not on „Meins“.
    expect(menu.mineCount).toBe(0)
    // Without an employee the account belongs to no facility: no team meetings, no notes, no templates.
    const loose = navMenu({ ...base, ...as('observer'), employeeId: null })
    expect(labels(loose.main)).toEqual(['Mein Dienstplan', 'Dienstplan', 'Kalender'])
    expect(labels(loose.mine)).toEqual(['Mein Urlaub', 'Meine Pflichttermine', 'Meine Gespräche'])
  })

  it('keeps a Mitarbeiter who may read the templates out of the office menu', () => {
    const menu = navMenu({ ...base, role: 'observer', can: key => key === 'printTemplates.view', employeeId: 9 })
    expect(menu.more).toEqual([])
    expect(labels(menu.main)).toEqual(['Mein Dienstplan', 'Kalender'])
    expect(labels(menu.mine)).toEqual(['Zu unterschreiben', 'Mein Urlaub', 'Meine Pflichttermine', 'Meine Notfallkontakte', 'Meine Gespräche', 'Meine Unfälle', 'Dokumente'])
    expect(menu.mine.at(-1)!.to).toBe('/documents')
  })

  it('counts the open requests to sign at „Zu unterschreiben“ and on „Meins“, only with a linked employee', () => {
    const staff = navMenu({ ...base, ...as('observer'), employeeId: 9, unread: 3, signOpen: 2 })
    expect(labels(staff.mine)[0]).toBe('Zu unterschreiben (2)')
    expect(staff.mineCount).toBe(2)
    const manager = navMenu({ ...base, ...as('admin'), employeeId: 3, unread: 1, signOpen: 2 })
    expect(labels(manager.mine).slice(0, 2)).toEqual(['Mein Dienstplan (1)', 'Zu unterschreiben (2)'])
    expect(manager.mineCount).toBe(3)
    const loose = navMenu({ ...base, ...as('observer'), employeeId: null, signOpen: 2 })
    expect(labels(loose.mine)).not.toContain('Zu unterschreiben')
    expect(loose.mineCount).toBe(0)
  })

  it('gives „Bewerbungen & Hospitationen“ its own entry only without the staff list (where it is a tab)', () => {
    const lead = navMenu({ ...base, role: 'group_lead', can: key => key === 'visits.applicants.view', employeeId: 9 })
    expect(lead.mine.at(-1)).toEqual({ label: 'Bewerbungen & Hospitationen', to: '/admin/employees/applicants', match: '/admin/employees/applicants' })
    const manager = navMenu({ ...base, role: 'admin', can: key => key === 'visits.applicants.view' || key === 'employees.view', employeeId: 3 })
    expect([...manager.main, ...manager.mine, ...manager.more].map(entry => entry.to)).not.toContain('/admin/employees/applicants')
  })

  it('shows „Dokumente“ for „Wissen“ alone, with the entries still to confirm', () => {
    const menu = navMenu({ ...base, role: 'observer', can: key => key === 'knowledge.view', employeeId: 9, knowledgeOpen: 2 })
    expect(menu.mine.at(-1)).toEqual({ label: 'Dokumente (2)', to: '/documents', match: '/documents' })
    expect(navMenu({ ...base, role: 'observer', can: key => key === 'knowledge.view', employeeId: 9 }).mine.at(-1)!.label).toBe('Dokumente')
    // In the row for the managers: the phone menu button counts it as well, "Mehr" holds nothing counted any more.
    const manager = navMenu({ ...base, ...as('admin'), employeeId: null, knowledgeOpen: 1 })
    expect(manager.main.find(entry => entry.to === '/documents')!.label).toBe('Dokumente (1)')
    expect(manager.moreCount).toBe(0)
  })

  it('counts the overdue requests to sign at „Mitarbeitende“ (its tab „Unterschriften“), no longer at „Dokumente“', () => {
    for (const role of ['admin', 'provider'] as const) {
      const manager = navMenu({ ...base, ...as(role), employeeId: null, knowledgeOpen: 1, signOverdue: 2 })
      expect(manager.main.find(entry => entry.to === '/admin/employees')!.label, role).toBe('Mitarbeitende (2)')
      expect(manager.main.find(entry => entry.to === '/documents')!.label, role).toBe('Dokumente (1)')
      expect(manager.moreCount, role).toBe(0)
      // The phone menu button counts both.
    }
    // Without the right to send, a count handed over is not shown (the layout does not load it then anyway).
    const noSender = navMenu({ ...base, can: key => key !== 'signRequests.manage' && base.can(key), signOverdue: 2 })
    expect(noSender.main.find(entry => entry.to === '/admin/employees')!.label).toBe('Mitarbeitende')
    // What came back since the account last opened „Unterschriften“ counts there as well.
    const returns = navMenu({ ...base, ...as('admin'), employeeId: null, signOverdue: 1, signReturns: 3 })
    expect(returns.main.find(entry => entry.to === '/admin/employees')!.label).toBe('Mitarbeitende (4)')
    expect(navMenu({ ...base, ...as('admin'), employeeId: null, signReturns: 2 }).main.find(entry => entry.to === '/admin/employees')!.label)
      .toBe('Mitarbeitende (2)')
    expect(navMenu({ ...base, can: key => key !== 'signRequests.manage' && base.can(key), signReturns: 2 })
      .main.find(entry => entry.to === '/admin/employees')!.label).toBe('Mitarbeitende')
    // A Mitarbeiter never sees it: no sender, no staff list.
    const staff = navMenu({ ...base, ...as('observer'), employeeId: 9, signOverdue: 2 })
    expect(staff.mine.find(entry => entry.to === '/documents')!.label).toBe('Dokumente')
  })

  it('has no entry „Unfälle“ any more: they are tabs of „Kinder“ and „Mitarbeitende“ (the own ones stay under „Meins“)', () => {
    for (const role of ['admin', 'provider', 'group_lead', 'observer'] as const) {
      const menu = navMenu({ ...base, ...as(role), employeeId: 5 })
      expect([...menu.main, ...menu.more].map(entry => entry.to), role).not.toContain('/admin/accidents')
      expect(menu.mine.map(entry => entry.to), role).toContain('/my/accidents')
    }
  })

  it('counts a Mitarbeiter\'s entries of „Wissen“ to confirm on „Meins“ and the phone menu button, like the managers\' ones', () => {
    const staff = navMenu({ ...base, ...as('observer'), employeeId: 9, unread: 1, signOpen: 2, knowledgeOpen: 3 })
    expect(staff.mine.find(entry => entry.to === '/documents')!.label).toBe('Dokumente (3)')
    expect(staff.mineCount).toBe(5)
    expect(staff.moreCount).toBe(0)
    // Without an employee there is no „Dokumente“ under „Meins“, so nothing is counted.
    const loose = navMenu({ ...base, ...as('observer'), employeeId: null, knowledgeOpen: 3 })
    expect(loose.mineCount).toBe(0)
  })

  it('puts „Dokumente“ into the row for an account that maintains the form templates only (tab „Bögen“)', () => {
    const menu = navMenu({ ...base, role: 'observer', can: key => key === 'formTemplates.manage', employeeId: 9 })
    expect(menu.main.at(-1)).toEqual({ label: 'Dokumente', to: '/documents', match: '/documents' })
    expect(menu.more).toEqual([])
    expect(labels(menu.mine)).not.toContain('Dokumente')
  })

  it('shows „Notizen“ to Leitung and Träger without an employee, to everyone else only with one', () => {
    for (const role of ['admin', 'provider'] as const) {
      expect(navMenu({ ...base, ...as(role) }).main.some(entry => entry.to === '/notes'), role).toBe(true)
    }
    for (const role of ['group_lead', 'observer'] as const) {
      expect(navMenu({ ...base, ...as(role) }).main.some(entry => entry.to === '/notes'), role).toBe(false)
      expect(navMenu({ ...base, ...as(role), employeeId: 5 }).main.some(entry => entry.to === '/notes'), role).toBe(true)
    }
    // Without the key (every role has it by default) there is no entry.
    expect(navMenu({ ...base, can: key => key !== 'notes.view' }).main.some(entry => entry.to === '/notes')).toBe(false)
    // Since 2026-12-03 „Notizen: lesen“ is a switch: a Mitarbeiter whose role has it off sees no entry either.
    const withoutNotes = effectivePermissions({ role: 'observer', roleBundles: [{ bundle: 'notesView', enabled: false, scope: null }] })
    expect(navMenu({ ...base, role: 'observer', employeeId: 5, can: key => withoutNotes.has(key) })
      .main.some(entry => entry.to === '/notes')).toBe(false)
  })

  it('gives the tablet only „Start“ (its start page is the one hub with every destination as a tile)', () => {
    const menu = navMenu({ ...base, ...as('terminal'), unread: 5, isPlanner: true, openCount: 2 })
    expect(menu.main).toEqual([{ label: 'Start', to: '/terminal', match: '/terminal' }])
    expect(navMenu({ ...base, ...as('terminal'), employeeId: 4 }).main.some(entry => entry.to === '/my/talks')).toBe(false)
    expect(menu.mine).toEqual([])
    expect(menu.more).toEqual([])
  })
})

describe('„Kontakte“ in the menu', () => {
  it('shows the address book to whoever maintains it, to everyone else only once contacts are marked for the staff', () => {
    const staff = { ...base, ...as('observer'), employeeId: 9 }
    expect(labels(navMenu(staff).mine)).not.toContain('Kontakte')
    expect(navMenu({ ...staff, staffContacts: true }).mine.slice(-2)).toEqual([
      { label: 'Dokumente', to: '/documents', match: '/documents' }, { label: 'Kontakte', to: '/contacts', match: '/contacts' },
    ])
    // A staff account without employee belongs to no facility.
    expect(labels(navMenu({ ...staff, employeeId: null, staffContacts: true }).mine)).not.toContain('Kontakte')
    // The Gruppenleitung (office layout) under „Mehr“, the same way („Dokumente“ is in its row).
    const lead = { ...base, ...as('group_lead'), employeeId: 9 }
    expect(labels(navMenu(lead).more)).toEqual([])
    expect(labels(navMenu({ ...lead, staffContacts: true }).more)).toEqual(['Kontakte'])
    // Leitung and Träger always (they maintain it); the tablet reaches it from its start page.
    expect(labels(navMenu(base).more)).toContain('Kontakte')
    expect(labels(navMenu({ ...base, ...as('terminal'), staffContacts: true }).main)).not.toContain('Kontakte')
  })

  it('shows no „Kontakte“ to an account whose „Kontakte: ansehen“ is off (a switch since 2026-12-04)', () => {
    const off = [{ bundle: 'contactsView', enabled: false, scope: null }]
    const withoutContacts = (role: 'admin' | 'group_lead' | 'observer') => {
      const keys = effectivePermissions({ role, roleBundles: off })
      return { ...base, role, employeeId: 9, can: (key: Parameters<NavViewer['can']>[0]) => keys.has(key), staffContacts: true }
    }
    expect(labels(navMenu(withoutContacts('observer')).mine)).not.toContain('Kontakte')
    expect(labels(navMenu(withoutContacts('group_lead')).more)).not.toContain('Kontakte')
    const leitung = navMenu(withoutContacts('admin'))
    expect([...leitung.main, ...leitung.mine, ...leitung.more].map(entry => entry.label)).not.toContain('Kontakte')
    // A Leitung whose „pflegen“ alone was taken away keeps reading what is marked for the staff.
    const manageOff = effectivePermissions({ role: 'admin', roleBundles: [{ bundle: 'contactsManage', enabled: false, scope: null }] })
    expect(labels(navMenu({ ...base, can: key => manageOff.has(key), staffContacts: true }).more)).toContain('Kontakte')
  })
})

describe('isEntryActive / isGroupActive', () => {
  const menu = navMenu({ ...base, employeeId: 1 })
  it('matches the entry and pages below it', () => {
    expect(isEntryActive('/plan/2025/3', menu.main[0]!)).toBe(true)
    expect(isEntryActive('/my/plan/2025/3', menu.main[0]!)).toBe(false)
    expect(isEntryActive('/admin/settings/groups/4', menu.more[4]!)).toBe(true)
    expect(isEntryActive('/team-meetings/12', menu.main.at(-3)!)).toBe(true)
    expect(isEntryActive('/documents', menu.main.at(-1)!)).toBe(true)
    expect(isEntryActive('/admin/settingsx', menu.more[4]!)).toBe(false)
    // The tabs belong to their entry: Schließzeiten and „Alle Anträge und Urlaube“ to „Kalender & Urlaub“, Krankheitstage
    // to Mitarbeiter, Rechte to Benutzer & Rechte.
    expect(isEntryActive('/admin/calendar/closures', menu.main.find(entry => entry.label === 'Kalender & Urlaub')!)).toBe(true)
    expect(isEntryActive('/admin/calendar/leave', menu.main.find(entry => entry.label === 'Kalender & Urlaub')!)).toBe(true)
    expect(isEntryActive('/admin/employees/sick-days', menu.main.find(entry => entry.label === 'Mitarbeitende')!)).toBe(true)
    expect(isEntryActive('/admin/employees/signatures', menu.main.find(entry => entry.label === 'Mitarbeitende')!)).toBe(true)
    expect(isEntryActive('/admin/employees/accidents', menu.main.find(entry => entry.label === 'Mitarbeitende')!)).toBe(true)
    expect(isEntryActive('/admin/users/rights', menu.more[3]!)).toBe(true)
  })
  it('marks "Mehr" and "Meins" active on their pages only', () => {
    expect(isGroupActive('/admin/users/rights', menu.more)).toBe(true)
    expect(isGroupActive('/admin/time', menu.more)).toBe(false)
    expect(isGroupActive('/my/plan/2026/1', menu.mine)).toBe(true)
    expect(isGroupActive('/plan/2026/1', menu.mine)).toBe(false)
  })
})

describe('navLabelWithCount', () => {
  it('adds the count in brackets only when there is one', () => {
    expect(navLabelWithCount('Meins', 2)).toBe('Meins (2)')
    expect(navLabelWithCount('Meins', 0)).toBe('Meins')
  })
})

/**
 * Rechte und Rollen Teil 1 (RF5): the menu of every role, written down from the role-based menu before it switched to
 * the permissions. `can` comes from the role defaults and today's per-person flags, as the session hands them over.
 */
describe('navMenu per role (unchanged by the permissions)', () => {
  type Pair = [label: string, to: string]
  const pairs = (entries: { label: string, to: string }[]): Pair[] => entries.map(entry => [entry.label, entry.to])
  function viewerOf(role: Role, options: { employeeId?: number | null, isPlanner?: boolean, canEditChildren?: boolean } = {}): NavViewer {
    const isPlanner = options.isPlanner ?? false
    const permissions = flaggedPermissions(role, { canEditChildren: options.canEditChildren, isLeavePlanner: isPlanner })
    return {
      role, can: key => permissions.has(key), employeeId: options.employeeId ?? null, isPlanner, openCount: 4, unread: 2,
      today: { year: 2026, month: 10 },
    }
  }
  const officeMain: Pair[] = [
    ['Dienstplan', '/plan/2026/10'], ['Zeiterfassung', '/admin/time'], ['Mitarbeitende', '/admin/employees'],
    ['Kinder', '/children'], ['Kalender & Urlaub', '/admin/calendar'], ['Teamsitzungen', '/team-meetings'], ['Notizen', '/notes'],
    ['Dokumente', '/documents'],
  ]
  // „Kalender & Urlaub“ (formerly „Kalender“ and „Urlaubsplanung“) counts a planner's open requests.
  const withPlanning: Pair[] = officeMain.map(([label, to]) => [label === 'Kalender & Urlaub' ? 'Kalender & Urlaub (4)' : label, to])
  // With the leave overview (Leitung, Träger) without being a planner: no count (the notice on remaining leave).
  const withOverview: Pair[] = officeMain
  // Schließzeiten, Krankheitstage and Rechte und Rollen are tabs of Kalender, Mitarbeiter and „Benutzer & Rechte“ now.
  const leitungMore: Pair[] = [
    // The address book (contacts.manage).
    ['Kontakte', '/contacts'], ['Kasse', '/cash'], ['Hygieneplan', '/hygiene'],
    ['Benutzer & Rechte', '/admin/users'], ['Einstellungen', '/admin/settings'],
  ]
  const providerMore: Pair[] = [...leitungMore, ['Datenschutz & Löschen', '/admin/retention'], ['Zugriffsprotokoll', '/admin/access-log']]
  const officeMine: Pair[] = [
    ['Mein Dienstplan (2)', '/my/plan/2026/10'], ['Zu unterschreiben', '/my/sign'], ['Mein Urlaub', '/my/leave'], ['Meine Pflichttermine', '/my/requirements'],
    ['Meine Notfallkontakte', '/my/emergency-contacts'], ['Meine Gespräche', '/my/talks'], ['Meine Unfälle', '/my/accidents'],
  ]
  const staffMain: Pair[] = [['Mein Dienstplan (2)', '/my/plan/2026/10'], ['Dienstplan', '/plan/2026/10'], ['Kalender', '/my/calendar']]
  const staffMainWithMeetings: Pair[] = [...staffMain, ['Teamsitzungen', '/team-meetings'], ['Notizen', '/notes']]
  const staffMine: Pair[] = [['Mein Urlaub', '/my/leave'], ['Meine Pflichttermine', '/my/requirements'], ['Meine Gespräche', '/my/talks']]
  // The print templates need a facility, which a staff account only has through its employee.
  // With a linked employee also the own emergency contacts (after „Meine Pflichttermine“).
  const staffMineWithTemplates: Pair[] = [
    ['Zu unterschreiben', '/my/sign'], ['Mein Urlaub', '/my/leave'], ['Meine Pflichttermine', '/my/requirements'],
    ['Meine Notfallkontakte', '/my/emergency-contacts'], ['Meine Gespräche', '/my/talks'], ['Meine Unfälle', '/my/accidents'], ['Dokumente', '/documents'],
  ]

  const cases: { name: string, viewer: NavViewer, main: Pair[], mine: Pair[], more: Pair[], mineCount: number }[] = [
    { name: 'Träger', viewer: viewerOf('provider'), main: withOverview, mine: [], more: providerMore, mineCount: 0 },
    {
      name: 'Träger with employee, planner', viewer: viewerOf('provider', { employeeId: 7, isPlanner: true }),
      main: withPlanning, mine: officeMine, more: providerMore, mineCount: 2,
    },
    { name: 'Leitung', viewer: viewerOf('admin'), main: withOverview, mine: [], more: leitungMore, mineCount: 0 },
    {
      name: 'Leitung with employee', viewer: viewerOf('admin', { employeeId: 3 }),
      main: withOverview, mine: officeMine, more: leitungMore, mineCount: 2,
    },
    {
      name: 'Leitung as leave planner', viewer: viewerOf('admin', { isPlanner: true }),
      main: withPlanning, mine: [], more: leitungMore, mineCount: 0,
    },
    {
      name: 'Leitung as leave planner with employee', viewer: viewerOf('admin', { employeeId: 3, isPlanner: true }),
      main: withPlanning, mine: officeMine, more: leitungMore, mineCount: 2,
    },
    { name: 'Mitarbeiter', viewer: viewerOf('observer'), main: staffMain, mine: staffMine, more: [], mineCount: 0 },
    {
      name: 'Mitarbeiter with employee', viewer: viewerOf('observer', { employeeId: 9 }),
      main: staffMainWithMeetings, mine: staffMineWithTemplates, more: [], mineCount: 0,
    },
    {
      name: 'Mitarbeiter with employee who maintains child records',
      viewer: viewerOf('observer', { employeeId: 9, canEditChildren: true }),
      main: staffMainWithMeetings, mine: staffMineWithTemplates, more: [], mineCount: 0,
    },
    {
      // The leave settings never name a Mitarbeiter as planner; the menu does not show the planning to one anyway.
      name: 'Mitarbeiter reported as planner', viewer: viewerOf('observer', { employeeId: 9, isPlanner: true }),
      main: staffMainWithMeetings, mine: staffMineWithTemplates, more: [], mineCount: 0,
    },
    {
      // Rechte Teil 3: „Kinder“ with the own account is an office key, so the office layout (own pages under „Meins“,
      // the templates under „Mehr“) with the own calendar view.
      name: 'Gruppenleitung with employee', viewer: viewerOf('group_lead', { employeeId: 9 }),
      main: [
        ['Dienstplan', '/plan/2026/10'], ['Kinder', '/children'], ['Kalender', '/my/calendar'], ['Teamsitzungen', '/team-meetings'],
        ['Notizen', '/notes'], ['Dokumente', '/documents'],
      ],
      mine: officeMine, more: [], mineCount: 2,
    },
    {
      name: 'tablet', viewer: viewerOf('terminal', { employeeId: 4, isPlanner: true }),
      main: [['Start', '/terminal']],
      mine: [], more: [], mineCount: 0,
    },
  ]

  it.each(cases)('$name', ({ viewer, main, mine, more, mineCount }) => {
    const menu = navMenu(viewer)
    expect(pairs(menu.main)).toEqual(main)
    expect(pairs(menu.mine)).toEqual(mine)
    expect(pairs(menu.more)).toEqual(more)
    expect(menu.mineCount).toBe(mineCount)
  })
})
