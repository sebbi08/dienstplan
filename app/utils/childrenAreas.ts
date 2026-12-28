/**
 * The areas of the children page and their sub-tabs: „Heute“ (attendance), „Wochenübersicht“ (the weekly overview, its
 * own area with that one sub-tab and so without a sub-tab row; `?tab=week` opens it), „Kinder“ (list, overview,
 * „Bezugserzieher“, birthdays, documents, open confirmations, the children's accidents of a year) and „Planung“ (planned children,
 * „Infogespräche“ with families before a Vormerkung, occupancy, Personalschlüssel, § 34 IfSG, archive).
 * Without manager rights the planned children are the last sub-tab of „Kinder“ instead (shown only as the tablet's
 * switches allow), and „Planung“ is never there. Each sub-tab keeps its own visibility; an area without a visible
 * sub-tab is not shown. The page opens with Heute → Anwesenheit unless the device remembers another visible sub-tab or
 * the address asks for one (`?tab=`).
 */

export const CHILDREN_TABS = [
  'attendance', 'week', 'list', 'overview', 'keyEducators', 'planned', 'infoVisits', 'birthdays', 'documents', 'open', 'accidents', 'occupancy', 'staffing',
  'ifsg', 'archive',
] as const
export type ChildrenTab = typeof CHILDREN_TABS[number]

export const CHILDREN_AREAS = ['today', 'week', 'children', 'planning'] as const
export type ChildrenArea = typeof CHILDREN_AREAS[number]

/** The sub-tabs of each area for Leitung and Träger, in their order on the page. */
export const AREA_TABS: Record<ChildrenArea, readonly ChildrenTab[]> = {
  today: ['attendance'],
  week: ['week'],
  children: ['list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open', 'accidents'],
  planning: ['planned', 'infoVisits', 'occupancy', 'staffing', 'ifsg', 'archive'],
}

/** For everybody else the planned children follow „Offen“ in „Kinder“; „Planung“ keeps only manager tabs. */
const STAFF_AREA_TABS: Record<ChildrenArea, readonly ChildrenTab[]> = {
  today: AREA_TABS.today,
  week: AREA_TABS.week,
  children: [...AREA_TABS.children, 'planned'],
  planning: AREA_TABS.planning.filter(tab => tab !== 'planned'),
}

export const DEFAULT_CHILDREN_TAB: ChildrenTab = 'attendance'

/** Who looks at the page: in the office the account, at the tablet the person who unlocked it. */
export interface ChildrenViewer {
  /** Leitung or Träger. */
  isManager: boolean
  onTablet: boolean
  /** The planned children may be shown (waitlist or future contracts); always for the managers. */
  showPlanned: boolean
  /** May keep the info visits with families (visits.manage); left out = no. */
  infoVisits?: boolean
  /** May see the facility's accident reports (accidents.manage, the own account's); left out = no. */
  accidents?: boolean
}

/** The sub-tabs of an area for this viewer (visible or not), in their order on the page. */
export function areaTabs(area: ChildrenArea, viewer: Pick<ChildrenViewer, 'isManager'>): readonly ChildrenTab[] {
  return (viewer.isManager ? AREA_TABS : STAFF_AREA_TABS)[area]
}

/**
 * Whether a sub-tab is shown. Occupancy, § 34 IfSG and archive are for Leitung and Träger only (also at the tablet), the
 * Personalschlüssel never at the tablet (its route is for the signed-in managers); the planned children need one of the
 * tablet's switches (always on for the managers). The server checks every request as well.
 */
export function childrenTabVisible(tab: ChildrenTab, viewer: ChildrenViewer): boolean {
  switch (tab) {
    case 'planned': return viewer.showPlanned
    case 'occupancy':
    case 'archive':
    case 'ifsg': return viewer.isManager
    case 'staffing': return viewer.isManager && !viewer.onTablet
    // „Infogespräche“ (visits.manage): never at the tablet (its routes are for signed-in accounts).
    case 'infoVisits': return !!viewer.infoVisits && !viewer.onTablet
    // „Unfälle“ (accidents.manage, formerly Mehr → „Unfälle“): never at the tablet (the overview is for signed-in accounts).
    case 'accidents': return !!viewer.accidents && !viewer.onTablet
    // „Bezugserzieher“: whoever sees the list with the own account (its route refuses the tablet).
    case 'keyEducators': return !viewer.onTablet
    default: return true
  }
}

/** The areas shown with their visible sub-tabs; an area without one is left out. */
export function visibleChildrenAreas(viewer: ChildrenViewer): { area: ChildrenArea; tabs: ChildrenTab[] }[] {
  return CHILDREN_AREAS
    .map(area => ({ area, tabs: areaTabs(area, viewer).filter(tab => childrenTabVisible(tab, viewer)) }))
    .filter(entry => entry.tabs.length > 0)
}

/** The area a sub-tab (or an old tab key) belongs to for this viewer: the planned children differ by role. */
export function areaOfTab(tab: ChildrenTab, viewer: Pick<ChildrenViewer, 'isManager'>): ChildrenArea {
  return CHILDREN_AREAS.find(area => areaTabs(area, viewer).includes(tab)) ?? 'today'
}

const isTab = (value: unknown): value is ChildrenTab => typeof value === 'string' && (CHILDREN_TABS as readonly string[]).includes(value)
const isArea = (value: unknown): value is ChildrenArea => typeof value === 'string' && (CHILDREN_AREAS as readonly string[]).includes(value)

/** The default sub-tab when nothing else applies: Heute → Anwesenheit, otherwise the first visible one. */
export function defaultChildrenTab(viewer: ChildrenViewer): ChildrenTab {
  if (childrenTabVisible(DEFAULT_CHILDREN_TAB, viewer)) return DEFAULT_CHILDREN_TAB
  return visibleChildrenAreas(viewer)[0]?.tabs[0] ?? DEFAULT_CHILDREN_TAB
}

/**
 * The sub-tab to open in an area: the one last used there if it is still visible, otherwise the area's first visible
 * one; null when the area has none.
 */
export function tabForArea(area: ChildrenArea, viewer: ChildrenViewer, last?: Partial<Record<ChildrenArea, ChildrenTab>>): ChildrenTab | null {
  const remembered = last?.[area]
  const tabs = areaTabs(area, viewer)
  if (remembered && tabs.includes(remembered) && childrenTabVisible(remembered, viewer)) return remembered
  return tabs.find(tab => childrenTabVisible(tab, viewer)) ?? null
}

/**
 * The sub-tab for a requested key: an old tab key (`?tab=occupancy`, the keys of the former single tab row) opens that
 * sub-tab in its area (`?tab=planned`: „Planung“ for the managers, „Kinder“ for everybody else), an area key (`?tab=planning`) the area's first visible sub-tab. Null when the key is unknown or
 * not visible to this viewer.
 */
export function requestedChildrenTab(requested: unknown, viewer: ChildrenViewer): ChildrenTab | null {
  if (isTab(requested)) return childrenTabVisible(requested, viewer) ? requested : null
  if (isArea(requested)) return tabForArea(requested, viewer)
  return null
}

/** What the device remembers: the sub-tab last open and the last one per area. */
export interface ChildrenTabMemory {
  tab: ChildrenTab | null
  last: Partial<Record<ChildrenArea, ChildrenTab>>
}

const MEMORY_KEY = 'dienstplan.childrenTab'

/** The remembered sub-tabs of this device; nothing when storage is unavailable or the value unreadable. */
export function readChildrenTabMemory(): ChildrenTabMemory {
  const memory: ChildrenTabMemory = { tab: null, last: {} }
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? 'null')
    if (!value || typeof value !== 'object') return memory
    const { tab, last } = value as { tab?: unknown; last?: unknown }
    if (isTab(tab)) memory.tab = tab
    if (last && typeof last === 'object') {
      for (const [area, entry] of Object.entries(last)) {
        // One device serves both roles at the tablet: a tab of the area in either layout is kept (checked again on use).
        if (isArea(area) && isTab(entry) && (AREA_TABS[area].includes(entry) || STAFF_AREA_TABS[area].includes(entry))) memory.last[area] = entry
      }
    }
  }
  catch {
    // Storage unavailable or unreadable: the page opens with its default.
  }
  return memory
}

export function writeChildrenTabMemory(memory: ChildrenTabMemory): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory))
  }
  catch {
    // Not remembered; switching still works on this page.
  }
}
