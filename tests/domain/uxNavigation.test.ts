import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LEAVE_DECISIONS_LINK, MOVED_PAGES, accidentsLocation, accidentsTabLink, calendarTabs, isAreaTabActive, leavePlanningLocation, movedLocation,
  staffAreaTabs, userTabs,
} from '../../app/utils/areaTabs'
import { navMenu } from '../../app/utils/navMenu'
import { accountRedirect, pageKeys } from '../../app/utils/routeAccess'
import { tabletStartTiles } from '../../app/utils/tabletStart'
import { de } from '../../app/locales/de'
import { openItemLinks, openItemsCount } from '../../app/utils/openItems'
import { effectivePermissions } from '../../shared/domain/permissionBundles'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { MyOpenItemsDto, Role } from '../../shared/types/api'

const canOf = (role: Role) => {
  const permissions = effectivePermissions({ role })
  return (key: PermissionKey) => permissions.has(key)
}
const page = (path: string) => readFileSync(join(process.cwd(), 'app', 'pages', path), 'utf8')
const NOTHING: MyOpenItemsDto = { knowledge: 0, sign: 0, signOverdue: 0, selfAssessments: 0, leaveDecisions: 0, leaveNotice: false, requirements: 0, changes: 0, leaveToDecide: 0, signOverdueAll: 0, signReturned: 0, signDeclined: 0 }

describe('former menu entries as tabs', () => {
  it('shows each role the tabs it may use', () => {
    expect(calendarTabs(canOf('admin'), { planner: false }).map(tab => tab.to)).toEqual(['/admin/calendar', '/admin/calendar/closures'])
    // One tab bar on Mitarbeiter: the list, „Bewerbungen & Hospitationen“ (?tab=applicants) and Krankheitstage.
    const staffTabs = staffAreaTabs(key => key === 'employees.view' || key === 'employees.sickness' || key === 'visits.applicants.view')
    expect(staffTabs.map(tab => [tab.label, tab.to, tab.tab])).toEqual([
      ['Mitarbeitende', '/admin/employees', undefined], ['Bewerbungen & Hospitationen', '/admin/employees', 'applicants'],
      ['Krankheitstage', '/admin/employees/sick-days', undefined], ['Listen', '/admin/employees/lists', undefined],
    ])
    expect(isAreaTabActive(staffTabs[0]!, { path: '/admin/employees', query: {} })).toBe(true)
    expect(isAreaTabActive(staffTabs[0]!, { path: '/admin/employees', query: { tab: 'applicants' } })).toBe(false)
    expect(isAreaTabActive(staffTabs[1]!, { path: '/admin/employees', query: { tab: 'applicants' } })).toBe(true)
    expect(isAreaTabActive(staffTabs[2]!, { path: '/admin/employees/sick-days', query: { year: '2026' } })).toBe(true)
    // „Listen“ stays marked on an open list (and only there, not on the staff list).
    expect(isAreaTabActive(staffTabs[3]!, { path: '/admin/employees/lists/5', query: {} })).toBe(true)
    expect(isAreaTabActive(staffTabs[3]!, { path: '/admin/employees', query: {} })).toBe(false)
    expect(isAreaTabActive(staffTabs[0]!, { path: '/admin/employees/lists/5', query: {} })).toBe(false)
    // The Leitung manages accounts, only the Träger the rights of the roles.
    expect(userTabs(canOf('admin')).map(tab => tab.to)).toEqual(['/admin/users'])
    expect(userTabs(canOf('provider')).map(tab => tab.to)).toEqual(['/admin/users', '/admin/users/rights'])
    expect(staffAreaTabs(key => key === 'employees.view')).toEqual([
      { label: 'Mitarbeitende', to: '/admin/employees' }, { label: 'Listen', to: '/admin/employees/lists' },
    ])
  })

  it('adds „Unterschriften“ (with the overdue ones) and „Unfälle“ to Mitarbeitende for exactly who sees them today', () => {
    // Leitung and Träger: every tab; the overdue requests to sign counted at „Unterschriften“.
    for (const role of ['admin', 'provider'] as const) {
      expect(staffAreaTabs(canOf(role), { signOverdue: 2 }).map(tab => [tab.label, tab.to]), role).toEqual([
        ['Mitarbeitende', '/admin/employees'], ['Bewerbungen & Hospitationen', '/admin/employees'],
        ['Krankheitstage', '/admin/employees/sick-days'], ['Unterschriften (2 überfällig)', '/admin/employees/signatures'],
        ['Unfälle', '/admin/employees/accidents'], ['Listen', '/admin/employees/lists'],
      ])
    }
    expect(staffAreaTabs(canOf('admin')).find(tab => tab.to === '/admin/employees/signatures')!.label).toBe('Unterschriften')
    // Each tab needs the key of the page it opens (signRequests.manage, accidents.manage), and only that one.
    const only = (key: PermissionKey) => staffAreaTabs(granted => granted === 'employees.view' || granted === key).map(tab => tab.to)
    expect(only('signRequests.manage')).toEqual(['/admin/employees', '/admin/employees/signatures', '/admin/employees/lists'])
    expect(only('accidents.manage')).toEqual(['/admin/employees', '/admin/employees/accidents', '/admin/employees/lists'])
    for (const tab of staffAreaTabs(canOf('provider'))) {
      for (const role of ['admin', 'group_lead', 'observer'] as const) {
        const viewer = { mustChangePassword: false, can: canOf(role) }
        // Whoever gets the tab may open its page; whoever may not, does not get the tab.
        expect(staffAreaTabs(canOf(role)).some(shown => shown.to === tab.to && shown.tab === tab.tab), `${tab.to} ${role}`)
          .toBe(accountRedirect(tab.to, viewer) === undefined && (tab.tab !== 'applicants' || canOf(role)('visits.applicants.view')))
      }
    }
    expect(staffAreaTabs(canOf('observer'))).toEqual([])
    // The new tab pages carry the tab bar with the count (useStaffAreaTabs), like the others of Mitarbeitende.
    for (const path of [
      'admin/employees/index.vue', 'admin/employees/sick-days.vue', 'admin/employees/signatures.vue', 'admin/employees/accidents.vue',
      'admin/employees/lists/index.vue', 'admin/employees/lists/[id].vue',
    ]) {
      expect(page(path), path).toContain('useStaffAreaTabs()')
    }
  })

  it('sends the former page Mehr → „Unfälle“ to the tab of Kinder or Mitarbeitende, keeping the year', () => {
    const at = (query: Record<string, string>, children = true) => accidentsLocation({ query, hash: '' }, { children })
    expect(at({})).toEqual({ path: '/children', query: { tab: 'accidents' }, hash: '' })
    expect(at({ year: '2025' })).toEqual({ path: '/children', query: { tab: 'accidents', year: '2025' }, hash: '' })
    expect(at({ year: '2025', filter: 'all' })).toEqual({ path: '/children', query: { tab: 'accidents', year: '2025' }, hash: '' })
    expect(at({ year: '2025', filter: 'child' })).toEqual({ path: '/children', query: { tab: 'accidents', year: '2025' }, hash: '' })
    expect(at({ year: '2025', filter: 'employee' })).toEqual({ path: '/admin/employees/accidents', query: { year: '2025' }, hash: '' })
    // Without the children's pages on the own account: the employees' tab (the Kinder tab would not open).
    expect(at({ filter: 'child' }, false)).toEqual({ path: '/admin/employees/accidents', query: {}, hash: '' })
    // A year that is no year is dropped (the tab opens the current one).
    expect(at({ year: 'x' })).toEqual({ path: '/children', query: { tab: 'accidents' }, hash: '' })
    expect(accidentsLocation({ query: {}, hash: '#a' }, { children: true })).toMatchObject({ hash: '#a' })
    // The reminder „Unfallanzeige an die Unfallkasse“ links to the tab of its kind.
    expect(accidentsTabLink('child', '2026')).toEqual({ path: '/children', query: { tab: 'accidents', year: '2026' } })
    expect(accidentsTabLink('employee', '2026')).toEqual({ path: '/admin/employees/accidents', query: { year: '2026' } })
    // The old page sends on (with the viewer's access to the children's pages); old and new addresses need the same key.
    expect(page('admin/accidents.vue')).toContain("navigateTo(accidentsLocation(to, { children: can('children.ownAccount') }), { replace: true })")
    expect(pageKeys('/admin/accidents')).toEqual(pageKeys('/admin/employees/accidents'))
    expect(page('admin/accidents.vue')).not.toContain('useFetch')
    // The tabs follow a later `?year=` (a reminder link clicked while the tab is open).
    const yearList = readFileSync(join(process.cwd(), 'app', 'components', 'accidents', 'YearList.vue'), 'utf8')
    expect(yearList).toContain('watch(() => route.query.year')
  })

  it('sends the old addresses to the tabs, keeping the query and the anchor; old and new address need the same key', () => {
    expect(MOVED_PAGES).toEqual({
      '/admin/closures': '/admin/calendar/closures', '/admin/sick-days': '/admin/employees/sick-days', '/admin/rights': '/admin/users/rights',
    })
    for (const [from, to] of Object.entries(MOVED_PAGES)) {
      expect(movedLocation(to, { query: { year: '2027' }, hash: '#x' }), from).toEqual({ path: to, query: { year: '2027' }, hash: '#x' })
      expect(pageKeys(from), from).toEqual(pageKeys(to))
      // Whoever may not open the tab is not sent there either: the old address answers the same way.
      for (const role of ['admin', 'observer', 'provider'] as const) {
        const viewer = { mustChangePassword: false, can: canOf(role) }
        expect(accountRedirect(from, viewer), `${from} ${role}`).toEqual(accountRedirect(to, viewer))
      }
      // Each old page sends to its tab (the redirect names the map entry).
      expect(page(`${from.slice(1)}.vue`), from).toContain(`movedLocation(MOVED_PAGES['${from}'], to)`)
    }
    // Each tab page carries the tab bar.
    for (const path of ['admin/calendar/index.vue', 'admin/calendar/closures.vue', 'admin/employees/index.vue', 'admin/employees/sick-days.vue', 'admin/users/index.vue', 'admin/users/rights.vue']) {
      expect(page(path), path).toContain('<AreaTabs :tabs=')
    }
  })
})

describe('„Kalender & Urlaub“ (formerly „Kalender“ and „Urlaubsplanung“)', () => {
  const tabsOf = (keys: PermissionKey[], planner = false) => calendarTabs(key => keys.includes(key), { planner }).map(tab => tab.label)

  it('shows each combination of rights the tabs it had on the two pages', () => {
    // Leitung and Träger by default: the calendar (with the notice on remaining leave) and the closures; a planner also
    // „Alle Anträge und Urlaube“ (formerly the second tab of „Urlaubsplanung“).
    expect(calendarTabs(canOf('admin'), { planner: false }).map(tab => tab.label)).toEqual(['Kalender', 'Schließzeiten'])
    expect(calendarTabs(canOf('provider'), { planner: true }).map(tab => [tab.label, tab.to])).toEqual([
      ['Kalender', '/admin/calendar'], ['Alle Anträge und Urlaube', '/admin/calendar/leave'], ['Schließzeiten', '/admin/calendar/closures'],
    ])
    // calendar.edit alone, the leave overview alone, a planner without calendar.edit, closures alone.
    expect(tabsOf(['calendar.edit'])).toEqual(['Kalender'])
    expect(tabsOf(['leave.overview'])).toEqual(['Kalender'])
    expect(tabsOf(['leave.overview', 'leave.plan'], true)).toEqual(['Kalender', 'Alle Anträge und Urlaube'])
    expect(tabsOf(['closures.manage'])).toEqual(['Schließzeiten'])
    expect(tabsOf([])).toEqual([])
    expect(calendarTabs(canOf('observer'), { planner: false })).toEqual([])
    // Whoever gets a tab may open its page.
    for (const role of ['admin', 'provider', 'group_lead', 'observer'] as const) {
      const viewer = { mustChangePassword: false, can: canOf(role) }
      for (const tab of calendarTabs(canOf(role), { planner: true })) expect(accountRedirect(tab.to, viewer), `${tab.to} ${role}`).toBeUndefined()
    }
  })

  it('opens the year calendar for calendar.edit or the leave overview, „Alle Anträge und Urlaube“ for the leave overview', () => {
    expect(pageKeys('/admin/calendar')).toEqual(['calendar.edit', 'leave.overview'])
    expect(pageKeys('/admin/calendar/leave')).toEqual(['leave.overview'])
    expect(pageKeys('/admin/calendar/closures')).toEqual(['closures.manage'])
    const only = (key: PermissionKey) => ({ mustChangePassword: false, can: (granted: PermissionKey) => granted === key })
    expect(accountRedirect('/admin/calendar', only('calendar.edit'))).toBeUndefined()
    expect(accountRedirect('/admin/calendar', only('leave.overview'))).toBeUndefined()
    expect(accountRedirect('/admin/calendar', only('closures.manage'))).toBe('/')
    expect(accountRedirect('/admin/calendar/leave', only('calendar.edit'))).toBe('/')
    // The print of the calendar stays calendar.edit's, the prints of the leave lists the leave overview's.
    expect(pageKeys('/admin/print/calendar/2026')).toEqual(['calendar.edit'])
    expect(pageKeys('/admin/print/leave-list/2026/1')).toEqual(['leave.overview'])
  })

  it('sends the old „Urlaubsplanung“ to the right tab, keeping the year and the anchor', () => {
    const at = (query: Record<string, string>, hash = '') => leavePlanningLocation({ query, hash })
    expect(at({})).toEqual({ path: '/admin/calendar', query: {}, hash: '' })
    expect(at({ year: '2027' }, '#x')).toEqual({ path: '/admin/calendar', query: { year: '2027' }, hash: '#x' })
    expect(at({ year: '2027', tab: 'all' })).toEqual({ path: '/admin/calendar/leave', query: { year: '2027' }, hash: '' })
    expect(at({ tab: 'planning' })).toEqual({ path: '/admin/calendar', query: {}, hash: '' })
    expect(page('admin/leave-planning.vue')).toContain('definePageMeta({ redirect: to => leavePlanningLocation(to) })')
    expect(page('admin/leave-planning.vue')).not.toContain('useFetch')
    // Whoever opened the old page opens where it leads (both new pages take the leave overview).
    for (const role of ['admin', 'observer', 'provider', 'group_lead'] as const) {
      const viewer = { mustChangePassword: false, can: canOf(role) }
      const old = accountRedirect('/admin/leave-planning', viewer)
      if (old === undefined) {
        expect(accountRedirect('/admin/calendar', viewer), role).toBeUndefined()
        expect(accountRedirect('/admin/calendar/leave', viewer), role).toBeUndefined()
      }
    }
    // „Offen für dich“: the open requests to decide, at the top of the year calendar.
    expect(LEAVE_DECISIONS_LINK).toBe('/admin/calendar#offene-antraege')
    expect(openItemLinks({ ...NOTHING, leaveToDecide: 2 })[0]!.to).toBe('/admin/calendar#offene-antraege')
    expect(readFileSync(join(process.cwd(), 'app', 'components', 'calendar', 'LeavePlanning.vue'), 'utf8')).toContain('id="offene-antraege"')
  })

  it('shows each part of the year calendar by its right, as on the two former pages', () => {
    // Line endings normalised: one assertion spans two lines, and a Windows checkout may have CRLF.
    const calendar = page('admin/calendar/index.vue').replace(/\r\n/g, '\n')
    // The calendar with Termine only for calendar.edit; the leave planning only for the planners (with the calendar of
    // the leave planning, without Termine, for a planner without calendar.edit) – both requested at once, in one
    // useAsyncData watching the year, so the grid and the counts never show different years.
    expect(calendar).toContain("await useAsyncData<Loaded>('admin-calendar', async () => {")
    expect(calendar).toContain("editor.value ? requestFetch<YearCalendarDto>('/api/calendar', { query: { year: shownYear } }) as Promise<YearCalendarDto> : null,")
    expect(calendar).toContain("canTab('leave.plan')\n      ? requestFetch<LeavePlanningDto | LeavePlanningSummaryDto>('/api/leave-planning', { query: { year: shownYear, summary: editor.value ? '1' : undefined } })")
    expect(calendar).toContain('const [calendarData, leave] = await Promise.all([')
    expect(calendar).toContain('}, { watch: [year] })')
    // Leave requests off or no planner there: no planning and no error; the planner flag from the layout's request.
    expect(calendar).toContain("const LEAVE_PLANNING_OFF = ['leave_requests_off', 'not_leave_planner']")
    expect(calendar).toContain("useNuxtData<LeaveSettingsDto>('leave-settings')")
    expect(calendar).not.toContain("useFetch<LeaveSettingsDto>('/api/leave-settings')")
    expect(calendar).toContain('<CalendarLeavePlanning v-if="planning"')
    expect(calendar).toContain(':editable="editor"')
    expect(calendar).toContain(':no-events="!editor"')
    expect(calendar).toContain('<section v-if="editor" class="max-w-4xl space-y-3">')
    expect(calendar).toContain('<template v-if="editor">')
    expect(calendar).toContain(`<LeaveForfeitList v-if="canTab('leave.overview')"`)
    // Without a calendar (the leave overview alone) the heading names the area; the „?“ fits what the viewer does.
    expect(calendar).toContain('{{ editor || calendar ? de.calendar.title : de.nav.calendarLeave }}')
    expect(calendar).toMatch(/<template v-if="planning"><HelpLink topic="leavePlanning" \/><\/template>\s*<template v-else-if="editor"><HelpLink topic="calendar" \/><\/template>\s*<template v-else-if="canTab\('leave\.overview'\)"><HelpLink topic="leaveNotice" \/><\/template>/)
    // The tab pages carry the tab bar with the shown year; the year is not written into the address (no route change: the
    // anchor #offene-antraege stays, „Offen für dich“ does not reload).
    for (const path of ['admin/calendar/index.vue', 'admin/calendar/leave.vue', 'admin/calendar/closures.vue']) {
      expect(page(path), path).toMatch(/<AreaTabs :tabs="calendarTabs\(\w+, \{ planner: isPlanner \}\)" :query="\{ year: String\(year\) \}" \/>/)
    }
    for (const path of ['admin/calendar/index.vue', 'admin/calendar/leave.vue']) expect(page(path), path).not.toContain('router.replace')
    // „Alle Anträge und Urlaube“ only for the planners (anyone else goes to the year calendar).
    expect(page('admin/calendar/leave.vue')).toContain("if (!can('leave.plan')) await navigateTo({ path: CALENDAR_PATH, query: route.query }, { replace: true })")
    expect(page('admin/calendar/leave.vue')).not.toContain('useFetch')
  })
})

describe('„Offen für dich“', () => {
  it('lists only the kinds with something open, each with its page', () => {
    expect(openItemLinks(NOTHING)).toEqual([])
    const links = openItemLinks({ knowledge: 2, sign: 3, signOverdue: 1, selfAssessments: 1, leaveDecisions: 1, leaveNotice: true, requirements: 2, changes: 0, leaveToDecide: 0, signOverdueAll: 0, signReturned: 0, signDeclined: 0 })
    expect(links.map(link => [link.label, link.to])).toEqual([
      ['3 Dokumente zu unterschreiben (1 überfällig)', '/my/sign'],
      // Straight to the list of the entries still to confirm, at the top of „Wissen“.
      ['2 Einträge „Gelesen und verstanden“', '/documents?tab=knowledge#knowledge-open'],
      ['1 Selbstbeurteilung ausfüllen', '/my/talks'],
      ['Hinweis zu deinem Resturlaub lesen', '/my/leave'],
      ['Rückmeldung zu deinem Urlaubsantrag', '/my/leave'],
      ['2 Pflichttermine überfällig', '/my/requirements'],
    ])
    expect(openItemLinks({ ...NOTHING, sign: 1 })[0]!.label).toBe('1 Dokument zu unterschreiben')
  })

  it('sits on „Mein Dienstplan“ and, as „Offen (n)“ with a side panel, on the Leitung\'s plan', () => {
    // Only in the current month (another month shows its days without it).
    expect(page('my/plan/[year]/[month].vue')).toContain('<OpenItemsCard v-if="isCurrentMonth" />')
    // Not in the plan editor at the tablet: the to-dos belong to the person's own account, not the shared screen.
    expect(page('plan/[year]/[month].vue')).toContain('<PlanOpenItemsButton v-if="isAdmin && !onTablet" />')
    expect(page('plan/[year]/[month].vue')).not.toContain('<OpenItemsCard')
  })

  it('„Offen (n)“ counts what the card\'s lines count', () => {
    expect(openItemsCount(openItemLinks(NOTHING))).toBe(0)
    const items = { knowledge: 2, sign: 3, signOverdue: 1, selfAssessments: 1, leaveDecisions: 2, leaveNotice: true, requirements: 2, changes: 0, leaveToDecide: 0, signOverdueAll: 0, signReturned: 0, signDeclined: 0 }
    expect(openItemLinks(items).map(link => link.count)).toEqual([3, 2, 1, 1, 2, 2])
    expect(openItemsCount(openItemLinks(items))).toBe(11)
    expect(de.openItems.button(11)).toBe('Offen (11)')
    // Pflichttermine to confirm (Leitung, Träger – also without a linked employee) count too.
    expect(openItemsCount(openItemLinks({ ...NOTHING, attendance: { count: 3, eventId: 9, year: 2026 } }))).toBe(3)
  })
})

describe('the tablet\'s start page', () => {
  it('holds every destination as a tile, by frequency, and shows „Kontakte“ only with contacts for the staff', () => {
    const without = tabletStartTiles({ showContacts: false, planPath: '/plan/2026/11' })
    expect(without.map(tile => tile.key)).toEqual(['stamp', 'children', 'documents', 'sign', 'notes', 'plan', 'teamMeetings', 'staffEmergency', 'hygiene', 'print'])
    expect(without.filter(tile => tile.big).map(tile => tile.key)).toEqual(['stamp', 'children'])
    expect(without.find(tile => tile.key === 'plan')!.action).toEqual({ kind: 'link', to: '/plan/2026/11' })
    expect(without.find(tile => tile.key === 'documents')).toMatchObject({ label: 'Dokumente', hint: 'Vorlagen und Wissen', action: { kind: 'link', to: '/documents' } })
    const withContacts = tabletStartTiles({ showContacts: true, planPath: '/plan/2026/11' })
    expect(withContacts.map(tile => tile.key)).toEqual(['stamp', 'children', 'documents', 'sign', 'notes', 'plan', 'teamMeetings', 'contacts', 'staffEmergency', 'hygiene', 'print'])
    // „Notfallkontakte Team“ asks for name and PIN on the start page itself (no unlock of the child records).
    expect(withContacts.find(tile => tile.key === 'staffEmergency')).toMatchObject({ label: 'Notfallkontakte Team', action: { kind: 'mode', mode: 'emergency' } })
    expect(page('terminal.vue')).toContain("'/api/terminal/staff-emergency-contacts', { method: 'POST'")
    // Every former header destination is a tile now; the header itself only leads back to the start page.
    const header = navMenu({ role: 'terminal', can: () => false, employeeId: null, isPlanner: false, openCount: 0, unread: 0, today: { year: 2026, month: 11 } })
    expect(header.main.map(entry => entry.to)).toEqual(['/terminal'])
    expect(withContacts.flatMap(tile => (tile.action.kind === 'link' ? [tile.action.to] : []))).toEqual(expect.arrayContaining(['/plan/2026/11', '/team-meetings', '/notes']))
    expect(page('terminal.vue')).toContain('tabletStartTiles({ showContacts: showContacts.value, planPath })')
  })
})
