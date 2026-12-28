import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHILDREN_AREAS, CHILDREN_TABS, areaOfTab, areaTabs, defaultChildrenTab, readChildrenTabMemory, requestedChildrenTab, tabForArea,
  visibleChildrenAreas, writeChildrenTabMemory, type ChildrenViewer,
} from '../../app/utils/childrenAreas'

const staffAtTablet: ChildrenViewer = { isManager: false, onTablet: true, showPlanned: false }
const staffAtTabletPlanned: ChildrenViewer = { isManager: false, onTablet: true, showPlanned: true }
const leaderAtTablet: ChildrenViewer = { isManager: true, onTablet: true, showPlanned: true }
const providerInOffice: ChildrenViewer = { isManager: true, onTablet: false, showPlanned: true }

const areas = (viewer: ChildrenViewer) => visibleChildrenAreas(viewer).map(entry => [entry.area, entry.tabs])

describe('visibleChildrenAreas', () => {
  it('shows staff at the tablet only Heute and Kinder', () => {
    expect(areas(staffAtTablet)).toEqual([
      ['today', ['attendance']],
      ['week', ['week']],
      ['children', ['list', 'overview', 'birthdays', 'documents', 'open']],
    ])
  })

  it('shows staff the planned children after „Offen“ in Kinder when the tablet switch allows it, never the Planung', () => {
    expect(areas(staffAtTabletPlanned)).toEqual([
      ['today', ['attendance']],
      ['week', ['week']],
      ['children', ['list', 'overview', 'birthdays', 'documents', 'open', 'planned']],
    ])
  })

  it('shows „Infogespräche“ after the planned children for whoever keeps them, never at the tablet', () => {
    expect(areas({ ...providerInOffice, infoVisits: true }).at(-1)).toEqual(['planning', ['planned', 'infoVisits', 'occupancy', 'staffing', 'ifsg', 'archive']])
    expect(areas({ ...leaderAtTablet, infoVisits: true }).at(-1)).toEqual(['planning', ['planned', 'occupancy', 'ifsg', 'archive']])
    expect(areas(providerInOffice).at(-1)![1]).not.toContain('infoVisits')
  })

  it('shows „Unfälle“ after „Offen“ in Kinder for whoever sees the accident reports, never at the tablet', () => {
    expect(areas({ ...providerInOffice, accidents: true })[2]).toEqual(['children', ['list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open', 'accidents']])
    expect(areas(providerInOffice)[2]![1]).not.toContain('accidents')
    expect(areas({ ...leaderAtTablet, accidents: true })[2]![1]).not.toContain('accidents')
    // A staff account given the right: before its planned children.
    expect(areas({ isManager: false, onTablet: false, showPlanned: true, accidents: true })[2])
      .toEqual(['children', ['list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open', 'accidents', 'planned']])
    // `?tab=accidents` (the old page Mehr → „Unfälle“ sends here) opens it, only for who sees it.
    expect(requestedChildrenTab('accidents', { ...providerInOffice, accidents: true })).toBe('accidents')
    expect(requestedChildrenTab('accidents', providerInOffice)).toBeNull()
    expect(areaOfTab('accidents', providerInOffice)).toBe('children')
  })

  it('shows „Bezugserzieher“ after „Übersicht“ in Kinder with the own account, never at the tablet', () => {
    expect(areas(providerInOffice)[2]).toEqual(['children', ['list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open']])
    // A Gruppenleitung's account (no manager): there too, before her planned children.
    expect(areas({ isManager: false, onTablet: false, showPlanned: true })[2])
      .toEqual(['children', ['list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open', 'planned']])
    expect(areas(leaderAtTablet)[2]![1]).not.toContain('keyEducators')
    expect(areas(staffAtTabletPlanned)[2]![1]).not.toContain('keyEducators')
    expect(requestedChildrenTab('keyEducators', providerInOffice)).toBe('keyEducators')
    expect(requestedChildrenTab('keyEducators', leaderAtTablet)).toBeNull()
    expect(areaOfTab('keyEducators', providerInOffice)).toBe('children')
  })

  it('adds the Planung for the Leitung at the tablet, without the Personalschlüssel', () => {
    expect(areas(leaderAtTablet)).toEqual([
      ['today', ['attendance']],
      ['week', ['week']],
      ['children', ['list', 'overview', 'birthdays', 'documents', 'open']],
      ['planning', ['planned', 'occupancy', 'ifsg', 'archive']],
    ])
  })

  it('shows the Träger in the office every sub-tab', () => {
    expect(visibleChildrenAreas(providerInOffice).flatMap(entry => entry.tabs)).toEqual([
      'attendance', 'week', 'list', 'overview', 'keyEducators', 'birthdays', 'documents', 'open', 'planned', 'occupancy', 'staffing', 'ifsg', 'archive',
    ])
  })

  it('keeps the planned children behind the switches for a manager as well', () => {
    expect(areas({ ...leaderAtTablet, showPlanned: false })).toContainEqual(['planning', ['occupancy', 'ifsg', 'archive']])
  })

  it('hides an area without a visible sub-tab', () => {
    expect(areas(staffAtTablet).some(([area]) => area === 'planning')).toBe(false)
  })

  it('puts every tab into exactly one area, for managers and for everybody else', () => {
    for (const isManager of [true, false]) {
      const all = CHILDREN_AREAS.flatMap(area => areaTabs(area, { isManager }))
      expect([...all].sort()).toEqual([...CHILDREN_TABS].sort())
    }
  })
})

describe('old tab keys and the default', () => {
  it('maps the old tab keys to their area', () => {
    for (const viewer of [providerInOffice, staffAtTabletPlanned]) {
      expect(areaOfTab('attendance', viewer)).toBe('today')
      expect(areaOfTab('week', viewer)).toBe('week')
      expect(areaOfTab('list', viewer)).toBe('children')
      expect(areaOfTab('overview', viewer)).toBe('children')
      expect(areaOfTab('birthdays', viewer)).toBe('children')
      expect(areaOfTab('documents', viewer)).toBe('children')
      expect(areaOfTab('open', viewer)).toBe('children')
      expect(areaOfTab('occupancy', viewer)).toBe('planning')
      expect(areaOfTab('staffing', viewer)).toBe('planning')
      expect(areaOfTab('archive', viewer)).toBe('planning')
    }
    // The planned children: Planung for Leitung and Träger, Kinder for everybody else.
    expect(areaOfTab('planned', providerInOffice)).toBe('planning')
    expect(areaOfTab('planned', leaderAtTablet)).toBe('planning')
    expect(areaOfTab('planned', staffAtTabletPlanned)).toBe('children')
  })

  it('opens an old tab key as that sub-tab when it is visible', () => {
    expect(requestedChildrenTab('occupancy', providerInOffice)).toBe('occupancy')
    expect(requestedChildrenTab('birthdays', staffAtTablet)).toBe('birthdays')
    expect(requestedChildrenTab('planned', staffAtTabletPlanned)).toBe('planned')
    expect(requestedChildrenTab('planned', leaderAtTablet)).toBe('planned')
    // `?tab=week` (old links to Heute → Wochenübersicht) opens the area „Wochenübersicht“, office and tablet alike.
    for (const viewer of [staffAtTablet, leaderAtTablet, providerInOffice]) {
      expect(requestedChildrenTab('week', viewer)).toBe('week')
      expect(tabForArea('week', viewer)).toBe('week')
    }
  })

  it('opens the planned children for staff only with the tablet switch on', () => {
    expect(requestedChildrenTab('planned', staffAtTablet)).toBeNull()
  })

  it('opens an area key with its first visible sub-tab', () => {
    expect(requestedChildrenTab('planning', providerInOffice)).toBe('planned')
    expect(requestedChildrenTab('planning', { ...leaderAtTablet, showPlanned: false })).toBe('occupancy')
    expect(requestedChildrenTab('children', staffAtTablet)).toBe('list')
  })

  it('ignores unknown keys and sub-tabs the viewer may not see', () => {
    expect(requestedChildrenTab('archive', staffAtTablet)).toBeNull()
    expect(requestedChildrenTab('ifsg', staffAtTablet)).toBeNull()
    expect(requestedChildrenTab('staffing', leaderAtTablet)).toBeNull()
    expect(requestedChildrenTab('planning', staffAtTablet)).toBeNull()
    expect(requestedChildrenTab('nothing', providerInOffice)).toBeNull()
    expect(requestedChildrenTab(['list'], providerInOffice)).toBeNull()
    expect(requestedChildrenTab(undefined, providerInOffice)).toBeNull()
  })

  it('opens with Heute → Anwesenheit', () => {
    expect(defaultChildrenTab(staffAtTablet)).toBe('attendance')
    expect(defaultChildrenTab(providerInOffice)).toBe('attendance')
  })

  it('returns to the sub-tab last used in an area while it is visible', () => {
    expect(tabForArea('children', staffAtTablet, { children: 'documents' })).toBe('documents')
    expect(tabForArea('planning', leaderAtTablet, { planning: 'staffing' })).toBe('planned')
    expect(tabForArea('planning', staffAtTablet, { planning: 'archive' })).toBeNull()
    expect(tabForArea('planning', staffAtTabletPlanned, { planning: 'planned' })).toBeNull()
    expect(tabForArea('children', staffAtTabletPlanned, { children: 'planned' })).toBe('planned')
    // The switch went off since: the area's first sub-tab.
    expect(tabForArea('children', staffAtTablet, { children: 'planned' })).toBe('list')
    // The Leitung at the same tablet has the planned children under Planung, not under Kinder.
    expect(tabForArea('children', leaderAtTablet, { children: 'planned' })).toBe('list')
    // A sub-tab of another area is no memory of this one.
    expect(tabForArea('today', staffAtTablet, { today: 'list' })).toBe('attendance')
  })
})

describe('children tab memory', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the sub-tab and the last one per area', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    })
    expect(readChildrenTabMemory()).toEqual({ tab: null, last: {} })
    writeChildrenTabMemory({ tab: 'occupancy', last: { children: 'birthdays', planning: 'occupancy' } })
    expect(readChildrenTabMemory()).toEqual({ tab: 'occupancy', last: { children: 'birthdays', planning: 'occupancy' } })
  })

  it('opens a weekly overview remembered from the time it was a sub-tab of Heute in its own area', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ tab: 'week', last: { today: 'week', children: 'birthdays' } }),
      setItem: () => {}, removeItem: () => {},
    })
    const memory = readChildrenTabMemory()
    // „Heute“ no longer has it: that area opens with Anwesenheit again.
    expect(memory).toEqual({ tab: 'week', last: { children: 'birthdays' } })
    for (const viewer of [staffAtTablet, providerInOffice]) {
      const tab = requestedChildrenTab(memory.tab, viewer)
      expect(tab).toBe('week')
      expect(areaOfTab(tab!, viewer)).toBe('week')
      expect(tabForArea('today', viewer, memory.last)).toBe('attendance')
    }
  })

  it('drops what it cannot read', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ tab: 'gone', last: { children: 'archive', planning: 'occupancy', nowhere: 'list' } }),
      setItem: () => {}, removeItem: () => {},
    })
    expect(readChildrenTabMemory()).toEqual({ tab: null, last: { planning: 'occupancy' } })
    vi.stubGlobal('localStorage', { getItem: () => '{"tab":', setItem: () => {}, removeItem: () => {} })
    expect(readChildrenTabMemory()).toEqual({ tab: null, last: {} })
  })

  it('works without storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
      removeItem: () => { throw new Error('blocked') },
    })
    expect(readChildrenTabMemory()).toEqual({ tab: null, last: {} })
    expect(() => writeChildrenTabMemory({ tab: 'list', last: {} })).not.toThrow()
  })
})
