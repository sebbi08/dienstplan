import type { LocationQuery, RouteLocationRaw } from 'vue-router'
import type { PermissionKey } from '#shared/domain/permissions'
import { de } from '~/locales/de'

/**
 * Former menu entries that live as a tab of another page now (smaller „Mehr“): Kalender | Alle Anträge und Urlaube
 * (formerly „Urlaubsplanung“) | Schließzeiten, Mitarbeiter | Krankheitstage, Benutzer | Rechte und Rollen. Each tab is
 * a page of its own (its address under the main page), or a `?tab=` of the page; the old addresses send there
 * (`movedLocation`, `leavePlanningLocation`).
 */
export interface AreaTab {
  label: string
  to: string
  /** A tab of the same page chosen by `?tab=` (e.g. „Bewerbungen & Hospitationen“ on Mitarbeiter). */
  tab?: string
}

type Can = (key: PermissionKey) => boolean
const only = (tabs: readonly [boolean, AreaTab][]): AreaTab[] => tabs.filter(([show]) => show).map(([, tab]) => tab)

/** „Kalender & Urlaub“ → „Kalender“: the year calendar, the open requests to decide and the limit. */
export const CALENDAR_PATH = '/admin/calendar'
/** „Kalender & Urlaub“ → „Alle Anträge und Urlaube“ (formerly „Urlaubsplanung“, `?tab=all`). */
export const LEAVE_LIST_PATH = '/admin/calendar/leave'
/** Where „Offen für dich“ sends a planner with open requests: their list at the top of „Kalender & Urlaub“ → „Kalender“. */
export const LEAVE_DECISIONS_LINK = `${CALENDAR_PATH}#offene-antraege`

/**
 * „Kalender & Urlaub“ (one menu entry since 2026-12-14, formerly „Kalender“ and „Urlaubsplanung“): the year calendar
 * with the leave planning (calendar.edit or the leave overview: the page shows each part by its right), „Alle Anträge und
 * Urlaube“ (the leave planners: leave.plan while leave requests are on, `planner` from /api/leave-settings) and the
 * closures (closures.manage).
 */
export const calendarTabs = (can: Can, viewer: { planner: boolean }): AreaTab[] => only([
  [can('calendar.edit') || can('leave.overview'), { label: de.nav.calendarShort, to: CALENDAR_PATH }],
  [viewer.planner && can('leave.overview'), { label: de.leaveYearList.tabAll, to: LEAVE_LIST_PATH }],
  [can('closures.manage'), { label: de.nav.closures, to: '/admin/calendar/closures' }],
])

/**
 * Where the former page „Urlaubsplanung“ (`/admin/leave-planning`) leads: `?tab=all` to „Alle Anträge und Urlaube“,
 * anything else to the year calendar (with the open requests and the limit); the year and the anchor stay.
 */
export function leavePlanningLocation(from: { query: LocationQuery; hash: string }): RouteLocationRaw {
  const { tab, ...query } = from.query
  return { path: tab === 'all' ? LEAVE_LIST_PATH : CALENDAR_PATH, query, hash: from.hash }
}

/**
 * „Mitarbeitende“: the staff list (employees.view), „Bewerbungen & Hospitationen“ on the same page (?tab=applicants,
 * visits.applicants.view), the sick days (employees.sickness), „Unterschriften“ (the requests to sign,
 * signRequests.manage, with the overdue ones and the new returns counted), the employees' accidents of a year
 * (accidents.manage) and „Listen“, the own lists with chosen columns (employees.view; the columns by the personnel file's
 * rights).
 */
export const staffAreaTabs = (can: Can, counts: { signOverdue?: number; signReturns?: number } = {}): AreaTab[] => only([
  [can('employees.view'), { label: de.nav.employees, to: '/admin/employees' }],
  [can('employees.view') && can('visits.applicants.view'), { label: de.visits.tabs.applicants, to: '/admin/employees', tab: 'applicants' }],
  [can('employees.sickness'), { label: de.nav.sickDays, to: '/admin/employees/sick-days' }],
  [can('signRequests.manage'), { label: de.signRequests.tabLabel(counts.signOverdue ?? 0, counts.signReturns ?? 0), to: SIGNATURES_PATH }],
  [can('accidents.manage'), { label: de.nav.accidents, to: ACCIDENTS_TABS.employee.path }],
  [can('employees.view'), { label: de.nav.staffLists, to: STAFF_LISTS_PATH }],
])

/** Mitarbeitende → „Listen“. */
export const STAFF_LISTS_PATH = '/admin/employees/lists'

/** „Benutzer & Rechte“: the accounts (users.manage) and the rights of the roles (rights.manage, the Träger's). */
export const userTabs = (can: Can): AreaTab[] => only([
  [can('users.manage'), { label: de.nav.users, to: '/admin/users' }],
  [can('rights.manage'), { label: de.nav.rights, to: '/admin/users/rights' }],
])

/** Whether the tab is the one shown: its page and its `?tab=` (none for the page's main tab); „Listen“ also on an open list. */
export const isAreaTabActive = (tab: AreaTab, route: { path: string; query: LocationQuery }): boolean =>
  (tab.to === STAFF_LISTS_PATH && route.path.startsWith(`${STAFF_LISTS_PATH}/`))
  || (route.path === tab.to && (typeof route.query.tab === 'string' ? route.query.tab : undefined) === tab.tab)

/** The old addresses of the former menu entries and the tab each one is now. */
export const MOVED_PAGES = {
  '/admin/closures': '/admin/calendar/closures',
  '/admin/sick-days': '/admin/employees/sick-days',
  '/admin/rights': '/admin/users/rights',
} as const

/** Where an old address leads: the new one, keeping the query (e.g. ?year=) and the anchor. */
export function movedLocation(path: string, from: { query: LocationQuery; hash: string }): RouteLocationRaw {
  return { path, query: from.query, hash: from.hash }
}

/** The former tab „Unterschriften“ of „Dokumente“ (`/documents?tab=signatures`): now a tab of Mitarbeitende. */
export const SIGNATURES_PATH = '/admin/employees/signatures'

/** Where `/documents?tab=signatures` leads: the tab of Mitarbeitende, keeping the other query values and the anchor. */
export function signaturesLocation(from: { query: LocationQuery; hash: string }): RouteLocationRaw {
  const { tab: _tab, ...query } = from.query
  return { path: SIGNATURES_PATH, query, hash: from.hash }
}

/** The tabs „Unfälle“ (formerly Mehr → „Unfälle“): the children's in Kinder → Kinder, the employees' on Mitarbeitende. */
export const ACCIDENTS_TABS = {
  child: { path: '/children', query: { tab: 'accidents' } },
  employee: { path: '/admin/employees/accidents', query: {} },
} as const

/** The tab „Unfälle“ for one kind of report, with the year when given (e.g. the link of a reminder). */
export function accidentsTabLink(subject: 'child' | 'employee', year?: string): { path: string; query: Record<string, string> } {
  const { path, query } = ACCIDENTS_TABS[subject]
  return { path, query: year === undefined ? { ...query } : { ...query, year } }
}

/**
 * Where the former page Mehr → „Unfälle“ (`/admin/accidents?year=…&filter=…`) leads: `filter=employee` to the tab of
 * Mitarbeitende, anything else (all, children) to the tab of Kinder – for whoever does not open the children's pages with
 * the own account to the tab of Mitarbeitende instead. The year and the anchor stay.
 */
export function accidentsLocation(from: { query: LocationQuery; hash: string }, viewer: { children: boolean }): RouteLocationRaw {
  const subject = from.query.filter === 'employee' || !viewer.children ? 'employee' : 'child'
  const year = typeof from.query.year === 'string' && /^\d{4}$/.test(from.query.year) ? from.query.year : undefined
  return { ...accidentsTabLink(subject, year), hash: from.hash }
}
