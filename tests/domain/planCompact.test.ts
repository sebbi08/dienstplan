import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dayInfoLines, escapeClosesOverview, noticesSummary, notificationCounts, readInfoHidden, writeInfoHidden } from '../../app/utils/planCompact'
import {
  PRINT_MIN_ZOOM, PRINT_PAGE_WIDTH, PRINT_WIDTHS, planColumnKinds, printHeadingNotes, printLayout, printLegendItem, printSearch, type PrintColumnKind,
} from '../../app/utils/planPrint'
import { printFileName } from '../../app/utils/printFileName'
import { readShortLabels, shiftShortLabel, shortLabelLegend, shortLabelTemplates, writeShortLabels } from '../../app/utils/shortLabels'
import { PDF_PATH } from '../../server/utils/pdf'
import type { CalendarEventDto, ReleaseNotificationStatusDto } from '../../shared/types/api'

const source = (path: string) => readFileSync(new URL(`../../app/${path}`, import.meta.url), 'utf8')

/** A browser storage stand-in: `fail` makes every access throw (private mode, blocked site data). */
function stubStorage(fail = false) {
  const store = new Map<string, string>()
  const guard = <T>(run: () => T) => () => {
    if (fail) throw new Error('blocked')
    return run()
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => guard(() => store.get(key) ?? null)(),
    setItem: (key: string, value: string) => guard(() => void store.set(key, value))(),
    removeItem: (key: string) => guard(() => void store.delete(key))(),
  })
  return store
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('„Dienste als Kürzel“ on the plan page', () => {
  it('is remembered per device and starts off', () => {
    const store = stubStorage()
    expect(readShortLabels()).toBe(false)
    writeShortLabels(true)
    expect(readShortLabels()).toBe(true)
    expect([...store.keys()]).toEqual(['dienstplan.planShortLabels'])
    writeShortLabels(false)
    expect(readShortLabels()).toBe(false)
    expect(store.size).toBe(0)
  })

  it('works without storage: off, and nothing throws', () => {
    stubStorage(true)
    expect(readShortLabels()).toBe(false)
    expect(() => writeShortLabels(true)).not.toThrow()
  })

  it('is passed to the table and the phone list for plan editors only, not linked to the print view', () => {
    const page = source('pages/plan/[year]/[month].vue')
    expect(page).toContain(':info-hidden="shownInfoHidden" :short-labels="shownShortLabels"')
    expect(page).toContain(':own-employee-id="user?.employeeId ?? null" :short-labels="shownShortLabels"')
    // Plan editors only: the others get no switch and always the times, whatever the device remembered.
    expect(page).toContain('const shownShortLabels = computed(() => isAdmin.value && shortLabels.value)')
    expect(page).toContain('v-if="isAdmin" size="sm" icon="i-lucide-case-sensitive"')
    expect(page).not.toContain('PRINT_SHORT_QUERY')
  })

  it('explains the shown Kürzel in a legend with their times and breaks, not those that keep their times', () => {
    const template = (
      id: number, shortLabel: string, label: string, start: number, end: number, breakStart: number | null = null, breakEnd: number | null = null,
    ) => ({
      id, shortLabel, label, start, end, breakStart, breakEnd, countsAsStaff: true, pairsWithPrepTime: false, homeOffice: false,
      sortOrder: id,
    })
    expect(shortLabelLegend([
      template(1, 'F', 'Frühdienst', 420, 900, 720, 750), template(2, 'S', 'Spätdienst', 600, 1080),
      // Two „T“ keep their times, so they need no key; neither does a Dienst without Kürzel.
      template(3, 'T', 'Teil 1', 480, 720), template(4, 'T', 'Teil 2', 720, 960), template(5, '', 'Ohne', 480, 960),
    ])).toEqual(['F = Frühdienst 7:00–15:00, Pause 12:00–12:30', 'S = Spätdienst 10:00–18:00'])
    // On the page while the switch is on, printed with Ctrl+P too (no print:hidden).
    const page = source('pages/plan/[year]/[month].vue')
    const legend = page.split('\n').find(line => line.includes('v-if="shortLegend.length"'))!
    expect(legend).not.toContain('print:hidden')
  })

  it('reads a Kürzel chip out with the times it stands for', () => {
    const chip = source('components/plan/PlanEntryChip.vue')
    expect(chip).toContain('<span v-if="short" class="sr-only">{{ shortTitle }}</span>')
  })
})

describe('„Info-Spalten ausblenden“', () => {
  it('is remembered per device and starts shown', () => {
    const store = stubStorage()
    expect(readInfoHidden()).toBe(false)
    writeInfoHidden(true)
    expect(readInfoHidden()).toBe(true)
    expect([...store.keys()]).toEqual(['dienstplan.planInfoHidden'])
    writeInfoHidden(false)
    expect(readInfoHidden()).toBe(false)
    expect(store.size).toBe(0)
  })

  it('works without storage: the columns show and nothing throws', () => {
    stubStorage(true)
    expect(readInfoHidden()).toBe(false)
    expect(() => writeInfoHidden(true)).not.toThrow()
    vi.stubGlobal('localStorage', undefined)
    expect(readInfoHidden()).toBe(false)
    expect(() => writeInfoHidden(false)).not.toThrow()
  })

  it('leaves a marker with what the hidden columns hold, in their order: Info 1, appointments, automatic events, Info 2', () => {
    const event: CalendarEventDto = { id: 1, date: '2026-11-05', endDate: null, start: 1140, end: 1260, title: 'Elternabend', visibility: 'all', groupIds: [], employeeIds: [], visibleToAll: false }
    expect(dayInfoLines({ date: '2026-11-05', info1: 'Ausflug', info2: '', events: [event], autoEvents: ['Geburtstag Anna'] }))
      .toEqual(['Info 1: Ausflug', 'Elternabend 19:00–21:00', 'Geburtstag Anna'])
    expect(dayInfoLines({ date: '2026-11-05', info1: 'Ausflug', info2: 'Küche zu', events: [event], autoEvents: ['Geburtstag Anna'] }))
      .toEqual(['Info 1: Ausflug', 'Elternabend 19:00–21:00', 'Geburtstag Anna', 'Info 2: Küche zu'])
    expect(dayInfoLines({ date: '2026-11-06', info1: '', info2: '', events: [], autoEvents: [] })).toEqual([])
  })
})

describe('appointments and automatic events in Info 1 (decided 30.11.2026)', () => {
  it('stand in the plan\'s Info 1 column, under its own text; Info 2 holds only its own text', () => {
    const grid = source('components/plan/PlanGrid.vue')
    expect(grid).toMatch(/<PlanDayEvents\s+v-if="note\.field === 'info1'"/)
    expect(grid).toContain('<PlanAutoEvents v-if="note.field === \'info1\'"')
    expect(grid).not.toMatch(/note\.field === 'info2'/)
    // Own text first, then the appointments, then the automatic events.
    expect(grid).toMatch(/<PlanInfoText[\s\S]*<PlanDayEvents[\s\S]*<PlanAutoEvents/)
  })

  it('stand under Info 1 in „Mein Dienstplan“ too: phone card and table column', () => {
    const myPlan = source('pages/my/plan/[year]/[month].vue')
    // Phone card (DayCard): Info 1, the appointments, the automatic events, then Info 2.
    expect(source('components/myPlan/DayCard.vue')).toMatch(/\{\{ day\.info1 \}\}<\/div>\s*<PlanDayEvents[^>]*\/>\s*<PlanAutoEvents[^>]*\/>\s*<div v-if="day\.info2"/)
    // Table: the Info 1 cell holds them, the Info 2 cell only its text.
    expect(myPlan).toMatch(/\{\{ day\.info1 \}\}\s*<PlanDayEvents[^>]*\/>\s*<PlanAutoEvents[^>]*\/>\s*<\/td>/)
    expect(myPlan).toContain('<td class="min-w-40 px-3 py-1.5 text-xs break-words">{{ day.info2 }}</td>')
  })

  it('come in the same order in the day overview when the Info columns are hidden', () => {
    const overview = source('components/plan/PlanDayOverviewPanel.vue')
    expect(overview).toMatch(/day\?\.info1[\s\S]*<PlanDayEvents[\s\S]*<PlanAutoEvents[\s\S]*day\.info2/)
  })
})

describe('the notices line above the plan', () => {
  const row = (employeeId: number, readAt: string | null, hasAccount = true): ReleaseNotificationStatusDto =>
    ({ employeeId, name: `P${employeeId}`, readAt, hasAccount })

  it('counts who was told, who has not read it and who has no account', () => {
    expect(notificationCounts([row(1, null), row(2, '2026-11-27T10:00:00Z'), row(3, null, false), row(4, null)]))
      .toEqual({ total: 4, unread: 2, noAccount: 1 })
    expect(notificationCounts([])).toEqual({ total: 0, unread: 0, noAccount: 0 })
  })

  it('sums up „Was noch fehlt“, the release and the notifications in one line, leaving out what has nothing to say', () => {
    expect(noticesSummary({
      setupOpen: 2, release: { at: '27.11.2026, 08:44', by: 'Leitung' }, notifications: { total: 5, unread: 2, noAccount: 1 },
    })).toEqual(['Was noch fehlt: 2 Punkte', 'Freigegeben am 27.11.2026, 08:44 von Leitung', 'Benachrichtigt: 5 (2 ungelesen, 2 gelesen, 1 ohne Konto)'])
    expect(noticesSummary({ setupOpen: 1, release: null, notifications: null })).toEqual(['Was noch fehlt: 1 Punkt'])
    expect(noticesSummary({ setupOpen: 0, release: null, notifications: { total: 0, unread: 0, noAccount: 0 } })).toEqual([])
    expect(noticesSummary({ setupOpen: 0, release: null, notifications: { total: 3, unread: 0, noAccount: 0 } })).toEqual(['Benachrichtigt: 3 (3 gelesen)'])
  })
})

describe('the compact plan page', () => {
  const page = source('pages/plan/[year]/[month].vue')

  it('keeps the setup line, the notifications and the to-dos off the page body and the day overview beside the plan', () => {
    expect(page).not.toContain('<PlanSetupNotice')
    expect(page).not.toContain('<PlanReleaseNotifications')
    expect(page).toContain('<PlanNoticesLine v-if="isAdmin"')
    expect(page).toContain('<USlideover')
    expect(page).toMatch(/<USlideover[\s\S]*<PlanDayOverviewPanel[\s\S]*embedded/)
    // The toolbar and the group filter share the header row.
    expect(page).toMatch(/<PlanHeader[\s\S]*<PlanToolbar[\s\S]*inline[\s\S]*<USelect[\s\S]*<\/PlanHeader>/)
  })

  it('closes the day overview on Escape, except in a field of the plan being typed in', () => {
    const element = (tagName: string, inOverview = false, isContentEditable = false) => ({
      tagName, isContentEditable, closest: (selector: string) => (inOverview && selector === '[data-day-overview]' ? {} : null),
    })
    expect(escapeClosesOverview(null)).toBe(true)
    expect(escapeClosesOverview(element('BUTTON'))).toBe(true)
    expect(escapeClosesOverview(element('BODY'))).toBe(true)
    // An Info text of the plan: Escape puts its saved text back and leaves the overview open.
    expect(escapeClosesOverview(element('TEXTAREA'))).toBe(false)
    expect(escapeClosesOverview(element('INPUT'))).toBe(false)
    expect(escapeClosesOverview(element('DIV', false, true))).toBe(false)
    // Inside the overview anything closes it.
    expect(escapeClosesOverview(element('INPUT', true))).toBe(true)
  })
})

describe('the plan printout on A4 landscape', () => {
  const kinds = (employees: number[], springer = 0): PrintColumnKind[] => planColumnKinds([
    ...employees.map((count, index) => ({ employees: Array.from({ length: count }), groupId: index + 1 })),
    ...(springer ? [{ employees: Array.from({ length: springer }), groupId: null }] : []),
  ])

  it('lays out the columns as the plan does: a group\'s people, then its „anwesend“ column', () => {
    expect(kinds([2, 1], 1)).toEqual(['employee', 'employee', 'attendance', 'employee', 'attendance', 'employee'])
    expect(planColumnKinds([{ employees: [1, 2, 3], groupId: null }])).toEqual(['employee', 'employee', 'employee'])
  })

  it('prints a small plan in one part at full size', () => {
    const layout = printLayout(kinds([3, 3], 1))
    expect(layout.parts).toEqual([{ from: 0, to: 9, withInfo: true, width: expect.any(Number) }])
    expect(layout.zoom).toBe(1)
  })

  it('scales a plan a little wider than the page down to the page width', () => {
    const layout = printLayout(kinds([4, 4, 2]))
    expect(layout.parts).toHaveLength(1)
    expect(layout.parts[0]!.width).toBeGreaterThan(PRINT_PAGE_WIDTH)
    expect(layout.zoom).toBeCloseTo(PRINT_PAGE_WIDTH / layout.parts[0]!.width)
    expect(layout.zoom).toBeGreaterThanOrEqual(PRINT_MIN_ZOOM)
  })

  it('splits a 25-person plan into two readable parts: every column once, „anwesend“ never cut off, Info in the last', () => {
    const columns = kinds([8, 8, 6], 3)
    const layout = printLayout(columns)
    expect(layout.parts).toHaveLength(2)
    expect(layout.parts[0]!.from).toBe(0)
    expect(layout.parts[0]!.to).toBe(layout.parts[1]!.from)
    expect(layout.parts[1]!.to).toBe(columns.length)
    expect(layout.parts.map(part => part.withInfo)).toEqual([false, true])
    expect(columns[layout.parts[1]!.from]).toBe('employee')
    expect(layout.zoom).toBeGreaterThanOrEqual(PRINT_MIN_ZOOM)
    for (const part of layout.parts) expect(part.width * layout.zoom).toBeLessThanOrEqual(PRINT_PAGE_WIDTH + 0.01)
    // The date column comes again in every part.
    const width = (part: { from: number; to: number; withInfo: boolean }) => PRINT_WIDTHS.date
      + columns.slice(part.from, part.to).reduce((sum, kind) => sum + PRINT_WIDTHS[kind], 0) + (part.withInfo ? 2 * PRINT_WIDTHS.info : 0)
    expect(layout.parts.map(part => part.width)).toEqual(layout.parts.map(width))
  })

  it('splits a very wide plan into more parts, each fitting the page', () => {
    const layout = printLayout(kinds([15, 15, 15], 5))
    expect(layout.parts.length).toBeGreaterThan(2)
    expect(layout.zoom).toBeGreaterThanOrEqual(PRINT_MIN_ZOOM)
    for (const part of layout.parts) expect(part.width * layout.zoom).toBeLessThanOrEqual(PRINT_PAGE_WIDTH + 0.01)
  })

  it('gives every part the same notes: „Teil i von n“, the release, the draft and the internal appointments', () => {
    const release = { releasedAt: '2026-11-27T07:44:00Z', releasedBy: 'Leitung', pendingCount: 2 }
    const notes = (part: number, parts: number, internal = true, admin = true) =>
      printHeadingNotes({ release, admin, internal, part, parts })
    expect(notes(1, 2)).toEqual([
      { text: 'Teil 1 von 2', strong: false },
      { text: 'Freigegeben am 27.11.2026, 08:44 von Leitung', strong: false },
      { text: 'Entwurf – 2 Änderungen noch nicht freigegeben', strong: true },
      { text: 'enthält interne Termine', strong: true },
    ])
    // Part 2 (with the Info columns and so the appointments) says the same.
    expect(notes(2, 2).slice(1)).toEqual(notes(1, 2).slice(1))
    expect(notes(2, 2)[0]).toEqual({ text: 'Teil 2 von 2', strong: false })
    // One part: no part label; the employees' view knows no draft; without internal appointments no such note.
    expect(notes(1, 1, false, false)).toEqual([{ text: 'Freigegeben am 27.11.2026, 08:44 von Leitung', strong: false }])
    expect(printHeadingNotes({ release: { releasedAt: null, releasedBy: null, pendingCount: 5 }, admin: true, internal: false, part: 1, parts: 1 }))
      .toEqual([{ text: 'Entwurf', strong: true }])
  })

  it('says „mit Stunden – nicht aushängen“ on every part of a printout with „Stunden mitdrucken“, never without', () => {
    const release = { releasedAt: '2026-11-27T07:44:00Z', releasedBy: 'Leitung', pendingCount: 0 }
    const notes = (hours: boolean | undefined, part = 1, parts = 2) => printHeadingNotes({ release, admin: true, internal: false, hours, part, parts })
    expect(notes(true)).toContainEqual({ text: 'mit Stunden – nicht aushängen', strong: true })
    expect(notes(true, 2)).toContainEqual({ text: 'mit Stunden – nicht aushängen', strong: true })
    expect(notes(false).map(note => note.text)).not.toContain('mit Stunden – nicht aushängen')
    expect(notes(undefined).map(note => note.text)).not.toContain('mit Stunden – nicht aushängen')
  })

  it('offers „Stunden mitdrucken“ only to plan editors, not remembered, and passes it on to the plan route and the PDF', () => {
    const page = source('pages/print/[year]/[month].vue')
    expect(page).toContain('const mayPrintHours = computed(() => can(\'plan.edit\'))')
    expect(page).toContain('v-if="mayPrintHours" v-model="hours"')
    expect(page).toContain('[PRINT_HOURS_QUERY]: \'1\'')
    expect(page).not.toMatch(/localStorage|useCookie/)
  })

  it('keeps the group\'s hours inside the „anwesend“ column: they wrap, never run into Info 1', () => {
    const grid = source('components/plan/PlanGrid.vue')
    const hoursLine = grid.split('\n').find(line => line.includes('v-if="cell.hours"'))!
    expect(hoursLine).not.toContain('whitespace-nowrap')
    expect(hoursLine).toContain('[overflow-wrap:anywhere]')
  })

  it('prints each part from a new page', () => {
    expect(source('pages/print/[year]/[month].vue')).toContain('break-before-page')
  })
})

describe('the PDF page of the plan printout', () => {
  // Every combination of group, „Interne Termine mitdrucken“ and „Stunden mitdrucken“, in the one order PDF_PATH accepts.
  it.each([
    [null, false, false, ''],
    [3, false, false, '?group=3'],
    [null, true, false, '?internal=1'],
    [null, false, true, '?hours=1'],
    [3, true, false, '?group=3&internal=1'],
    [3, false, true, '?group=3&hours=1'],
    [null, true, true, '?internal=1&hours=1'],
    [3, true, true, '?group=3&internal=1&hours=1'],
  ] as const)('group %s, internal %s, hours %s → „%s“, accepted for the PDF', (group, internal, hours, expected) => {
    const search = printSearch({ group, internal, hours })
    expect(search).toBe(expected)
    expect(PDF_PATH.test(`/print/2026/12${search}`)).toBe(true)
  })

  // „Dienste als Kürzel“ goes last, with or without the others.
  it.each([
    [null, false, false, '?short=1'],
    [3, false, false, '?group=3&short=1'],
    [null, true, false, '?internal=1&short=1'],
    [null, false, true, '?hours=1&short=1'],
    [3, true, true, '?group=3&internal=1&hours=1&short=1'],
  ] as const)('with „Dienste als Kürzel“: group %s, internal %s, hours %s → „%s“, accepted for the PDF', (group, internal, hours, expected) => {
    const search = printSearch({ group, internal, hours, short: true })
    expect(search).toBe(expected)
    expect(PDF_PATH.test(`/print/2026/12${search}`)).toBe(true)
  })

  it('is what the print page passes to „PDF herunterladen“', () => {
    expect(source('pages/print/[year]/[month].vue'))
      .toContain('const search = computed(() => printSearch({ group: group.value, internal: internal.value, hours: hours.value, short: short.value }))')
  })

  it('offers „Dienste als Kürzel“ to everyone who prints, not remembered, hidden in the printout', () => {
    const page = source('pages/print/[year]/[month].vue')
    expect(page).toContain('<UCheckbox v-model="short" :label="de.plan.printShort" :description="de.plan.printShortHint" class="print:hidden" />')
    expect(page).toContain(':short-labels="short"')
    expect(page).not.toMatch(/localStorage|useCookie/)
  })
})

describe('„Dienste als Kürzel“ in the printout', () => {
  // Frühdienst 7:00–15:00 with a standard break 12:00–12:30; Spät without a break; one without a Kürzel.
  const templates = [
    { id: 1, shortLabel: 'F', start: 420, end: 900, breakStart: 720, breakEnd: 750 },
    { id: 2, shortLabel: 'S', start: 600, end: 1080, breakStart: null, breakEnd: null },
    { id: 3, shortLabel: ' ', start: 480, end: 960, breakStart: null, breakEnd: null },
  ]
  const printable = shortLabelTemplates(templates)
  const shift = (overrides: Partial<Parameters<typeof shiftShortLabel>[0]> = {}): Parameters<typeof shiftShortLabel>[0] => ({
    kind: 'shift', templateId: 1, start: 420, end: 900, breakStart: 720, breakEnd: 750, ...overrides,
  })

  it('prints the Kürzel for a shift with its Dienst\'s times, without the standard break line', () => {
    expect(shiftShortLabel(shift(), printable)).toEqual({ shortLabel: 'F', showBreak: false })
    expect(shiftShortLabel(shift({ templateId: 2, start: 600, end: 1080, breakStart: null, breakEnd: null }), printable))
      .toEqual({ shortLabel: 'S', showBreak: false })
  })

  it('keeps the times when they were changed for the day, or without a Dienst or Kürzel', () => {
    expect(shiftShortLabel(shift({ start: 450 }), printable)).toBeNull()
    expect(shiftShortLabel(shift({ end: 930 }), printable)).toBeNull()
    expect(shiftShortLabel(shift({ templateId: null }), printable)).toBeNull()
    expect(shiftShortLabel(shift({ kind: 'special', templateId: null }), printable)).toBeNull()
    // A Dienst of another facility (a help-out) is not in the plan's legend.
    expect(shiftShortLabel(shift({ templateId: 99 }), printable)).toBeNull()
    expect(shiftShortLabel(shift({ templateId: 3, start: 480, end: 960, breakStart: null, breakEnd: null }), printable)).toBeNull()
  })

  it('shows the break line when the break differs from the Dienst\'s, and the times when its break was removed', () => {
    expect(shiftShortLabel(shift({ breakStart: 750, breakEnd: 780 }), printable)).toEqual({ shortLabel: 'F', showBreak: true })
    expect(shiftShortLabel(shift({ templateId: 2, start: 600, end: 1080, breakStart: 780, breakEnd: 810 }), printable))
      .toEqual({ shortLabel: 'S', showBreak: true })
    // The Frühdienst without its standard break that day: the Kürzel would hide that, so the times are printed.
    expect(shiftShortLabel(shift({ breakStart: null, breakEnd: null }), printable)).toBeNull()
  })

  it('keeps the times of Dienste whose Kürzel is not unique', () => {
    const twice = shortLabelTemplates([...templates, { id: 4, shortLabel: 'F ', start: 420, end: 720, breakStart: null, breakEnd: null }])
    expect([...twice.keys()]).toEqual([2])
    expect(shiftShortLabel(shift(), twice)).toBeNull()
    expect(shiftShortLabel(shift({ templateId: 4, end: 720, breakStart: null, breakEnd: null }), twice)).toBeNull()
  })

  it('names the standard break in the legend when the Kürzel stand for it', () => {
    const early = { ...templates[0]!, label: 'Frühdienst' }
    expect(printLegendItem(early, false)).toBe('F = Frühdienst 7:00–15:00')
    expect(printLegendItem(early, true)).toBe('F = Frühdienst 7:00–15:00, Pause 12:00–12:30')
    expect(printLegendItem({ ...templates[1]!, label: 'Spätdienst' }, true)).toBe('S = Spätdienst 10:00–18:00')
  })

  it('draws the grid\'s lines black (screen and print, the same component), the week row\'s thicker', () => {
    const grid = source('components/plan/PlanGrid.vue')
    expect(grid).not.toMatch(/border border-gray-\d00/)
    expect(grid).toContain('before:border before:border-black')
    expect(grid).toContain('border border-y-2 border-black')
    // The plan's outer frame on screen too (print has none).
    expect(grid).toContain('rounded-lg ring-1 ring-black')
    expect(source('pages/print/[year]/[month].vue')).toContain('<PlanGrid')
  })

  it('is the one switch of the grid, set by the print view and by the plan page', () => {
    const grid = source('components/plan/PlanGrid.vue')
    expect(grid).toContain('props.shortLabels ? shiftShortLabel(entry, shortTemplates.value) : null')
    expect(source('pages/print/[year]/[month].vue')).toContain('printLegendItem(template, short)')
  })
})

describe('PDF file names', () => {
  it('end in „-intern“ with „Interne Termine mitdrucken“, so the two printouts are not mixed up', () => {
    expect(printFileName(['Dienstplan', 2026, '12', null], false)).toBe('Dienstplan-2026-12')
    expect(printFileName(['Dienstplan', 2026, '12', null], true)).toBe('Dienstplan-2026-12-intern')
    expect(printFileName(['Dienstplan', 2026, '12', 'Bären'], true)).toBe('Dienstplan-2026-12-Baeren-intern')
    expect(printFileName(['Jahreskalender', 2027, undefined], true)).toBe('Jahreskalender-2027-intern')
    expect(printFileName(['Jahreskalender', 2027, 'Füchse'], false)).toBe('Jahreskalender-2027-Fuechse')
  })

  it('end in „-mit-Stunden“ with the plan\'s „Stunden mitdrucken“, after „-intern“', () => {
    expect(printFileName(['Dienstplan', 2026, '12', null], false, true)).toBe('Dienstplan-2026-12-mit-Stunden')
    expect(printFileName(['Dienstplan', 2026, '12', 'Bären'], true, true)).toBe('Dienstplan-2026-12-Baeren-intern-mit-Stunden')
    expect(printFileName(['Dienstplan', 2026, '12', null], false, false)).toBe('Dienstplan-2026-12')
  })

  it('is used by the plan\'s and the year calendar\'s print pages with their „internal“ (and the plan\'s „hours“) choice', () => {
    expect(source('pages/print/[year]/[month].vue'))
      .toContain('printFileName([\'Dienstplan\', year, String(month).padStart(2, \'0\'), groupName.value], internal.value, hours.value)')
    expect(source('pages/admin/print/calendar/[year].vue')).toContain('printFileName([\'Jahreskalender\', year, name], internal.value)')
  })
})
