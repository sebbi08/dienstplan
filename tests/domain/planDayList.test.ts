import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { EmployeeColumnDto, EntryDto, MonthPlanDto, PlanDayDto } from '../../shared/types/api'
import { dayListItems, dayStep, planDayList, planViewMode, readPlanView, startsAtScreenEdge, swipeStep, writePlanView } from '../../app/utils/planDayList'
import { planCellReader } from '../../app/utils/planCells'

const DATE = '2026-12-04'
function day(date: string, values: Partial<PlanDayDto> = {}): PlanDayDto {
  return {
    date, weekday: new Date(`${date}T12:00:00Z`).getUTCDay() === 0 ? 6 : new Date(`${date}T12:00:00Z`).getUTCDay() - 1,
    isWeekend: false, holidayKey: null, closureLabel: null, info1: '', info2: '', autoEvents: [], events: [],
    opening: null, groupOpening: {}, ...values,
  }
}
const column = (id: number, name: string, groupId: number | null, helpFrom: string | null = null): EmployeeColumnDto =>
  ({ id, name, shortName: name.slice(0, 2), helpFrom, groupId })
function entry(employeeId: number, values: Partial<EntryDto>): EntryDto {
  return {
    id: employeeId * 100 + Math.floor(Math.random() * 99), employeeId, date: DATE, kind: 'special', templateId: null, codeId: null, codeKey: null,
    creditMode: 'timed', start: 525, end: 1020, breakStart: null, breakEnd: null, countsAsStaff: true, note: null, helpFacilityId: null,
    groupId: null, homeOffice: false, label: '8:45–17:00', shortLabel: null, color: 'shift', ...values,
  } as EntryDto
}
function plan(values: Partial<MonthPlanDto>): MonthPlanDto {
  return {
    year: 2026, month: 12, facilityName: null, facilityId: 1, facilityNames: { 1: 'Sonnenschein', 2: 'Regenbogen' },
    days: [day(DATE)], employees: [], entries: [], groups: [], attendance: {}, changes: {}, templates: [], codes: [],
    reportSickCodeId: null, admin: null, parentalLeave: { cells: [], label: 'absent' },
    longAbsence: { people: [], hidden: [], cells: {}, dutyCells: [] },
    ...values,
  } as MonthPlanDto
}

const groups = [{ id: 7, name: 'Mäuse' }, { id: 8, name: 'Bären' }] as MonthPlanDto['groups']

describe('the team plan as a day list (phones)', () => {
  it('groups the people by group, the viewer\'s own group first, and sorts by the start of their duty', () => {
    const list = planDayList(plan({
      groups,
      employees: [column(1, 'Anna', 7), column(2, 'Berta', 7), column(3, 'Clara', 8), column(4, 'Dora', 8), column(5, 'Emil', null)],
      entries: [
        entry(1, { start: 525, end: 1020, label: '8:45–17:00' }),
        entry(2, { start: 420, end: 795, label: '7:00–13:15' }),
        entry(3, { start: 660, end: 960, label: '11:00–16:00' }),
        entry(5, { start: 450, end: 945, label: '7:30–15:45' }),
      ],
      attendance: { 7: { [DATE]: 2 }, 8: { [DATE]: 1 } },
    }), DATE, { ownEmployeeId: 3 })
    expect(list.groups.map(group => [group.label, group.own, group.present])).toEqual([
      ['Bären', true, 1], ['Mäuse', false, 2], ['Springer', false, null],
    ])
    // Within a group: the earliest duty first, someone without any entry („frei“) last.
    expect(list.groups[0]!.people.map(person => [person.name, person.own, person.off])).toEqual([['Clara', true, false], ['Dora', false, true]])
    expect(list.groups[1]!.people.map(person => person.name)).toEqual(['Berta', 'Anna'])
    expect(list.groups[1]!.people[0]!.items).toEqual([expect.objectContaining({ kind: 'entry', entry: expect.objectContaining({ label: '7:00–13:15' }) })])
  })

  it('keeps the group chosen above the plan (its block, the Springer and the helpers)', () => {
    const list = planDayList(plan({
      groups, employees: [column(1, 'Anna', 7), column(3, 'Clara', 8), column(9, 'Hilde', null, 'Regenbogen')],
    }), DATE, { groupId: 8, ownEmployeeId: 1 })
    expect(list.groups.map(group => group.label)).toEqual(['Bären', 'Aushilfen'])
  })

  it('shows every cell as the table shows it to the viewer: masked codes, Elternzeit, long absence, help-outs, „belegt“', () => {
    const list = planDayList(plan({
      employees: [column(1, 'Anna', null), column(2, 'Berta', null), column(3, 'Clara', null), column(4, 'Dora', null), column(9, 'Hilde', null, 'Regenbogen')],
      entries: [
        // A private code as the server sends it to someone who may not see it.
        entry(1, { kind: 'code', codeKey: null, creditMode: 'daily_target', start: null, end: null, label: 'abwesend', color: 'absent' }),
        // A help-out in another facility: one marker with its times, never the entry itself.
        entry(4, { start: 480, end: 720, label: '8:00–12:00', helpFacilityId: 2 }),
        // A duty with its break, counting for another group, with a note.
        entry(3, { start: 450, end: 945, breakStart: 690, breakEnd: 720, label: '7:30–15:45', groupId: 8, note: 'Ausflug' }),
      ],
      parentalLeave: { cells: [`2|${DATE}`], label: 'absent' },
      longAbsence: { people: [], hidden: [], cells: {}, dutyCells: [] },
      admin: { helperBusy: { 9: [DATE] }, pendingChanges: {} } as unknown as MonthPlanDto['admin'],
    }), DATE, { ownEmployeeId: null })
    const people = new Map(list.groups.flatMap(group => group.people).map(person => [person.name, person]))
    expect(people.get('Anna')!.items).toEqual([expect.objectContaining({ kind: 'entry', entry: expect.objectContaining({ label: 'abwesend' }) })])
    expect(people.get('Berta')!.items).toEqual([{ kind: 'text', text: 'abwesend' }])
    expect(people.get('Dora')!.items).toEqual([{ kind: 'marker', facility: 'Regenbogen', lines: ['8:00–12:00'] }])
    expect(people.get('Hilde')!.items).toEqual([{ kind: 'text', text: 'belegt' }])
    expect(people.get('Clara')!.items).toEqual([expect.objectContaining({ kind: 'entry', groupName: null, entry: expect.objectContaining({ note: 'Ausflug' }) })])
  })

  it('names the long absence as the server sent it (the reason only for who may see it)', () => {
    const list = planDayList(plan({
      employees: [column(1, 'Anna', null), column(2, 'Berta', null)],
      longAbsence: { people: [], hidden: [], cells: { [`1|${DATE}`]: null, [`2|${DATE}`]: 'sick' }, dutyCells: [] },
    }), DATE, { ownEmployeeId: null })
    const items = list.groups[0]!.people.map(person => [person.name, person.items])
    expect(items).toEqual([['Anna', [{ kind: 'text', text: 'abwesend' }]], ['Berta', [{ kind: 'text', text: 'Langzeitkrank' }]]])
  })

  it('tags a duty for another group than the home group, as the table does', () => {
    const list = planDayList(plan({
      groups, employees: [column(1, 'Anna', 7)], entries: [entry(1, { groupId: 8 })],
    }), DATE, { ownEmployeeId: 1 })
    expect(list.groups[0]!.people[0]!.items).toEqual([expect.objectContaining({ kind: 'entry', groupName: 'Bären' })])
  })

  it('puts the day\'s Info, appointments, holiday and opening hours at the top', () => {
    const list = planDayList(plan({
      days: [day(DATE, {
        info1: 'Fotograf', info2: 'Küche zu', autoEvents: ['Geburtstag Emil'], holidayKey: null, closureLabel: 'Teamtag',
        opening: { open: 420, close: 1020, closed: false } as PlanDayDto['opening'],
        events: [{ id: 1, date: DATE, endDate: null, start: 1140, end: 1260, title: 'Elternabend' } as PlanDayDto['events'][number]],
      })],
    }), DATE, { ownEmployeeId: null })
    expect(list.info).toEqual(['Info 1: Fotograf', 'Elternabend 19:00–21:00', 'Geburtstag Emil', 'Info 2: Küche zu'])
    expect(list.dayLabel).toBe('Teamtag')
    expect(list.hours).toBe('7:00–17:00')
  })

  it('has nothing for a date outside the month\'s days', () => {
    expect(planDayList(plan({}), '2026-11-30', { ownEmployeeId: null }).groups).toEqual([])
  })
})

describe('the day list and the table read the same cells', () => {
  it('builds every line from the cell the table shows (planCellReader, used by PlanGrid too), in a table cell\'s order', () => {
    const shared = plan({
      employees: [column(1, 'Anna', null), column(9, 'Hilde', null, 'Regenbogen')],
      entries: [entry(1, { start: 450, end: 945, label: '7:30–15:45' })],
      parentalLeave: { cells: [`9|${DATE}`], label: 'parental_leave' },
      longAbsence: { people: [], hidden: [], cells: { [`9|${DATE}`]: null }, dutyCells: [] },
      admin: { helperBusy: { 9: [DATE] }, pendingChanges: {} } as unknown as MonthPlanDto['admin'],
    })
    const read = planCellReader(shared)
    const list = planDayList(shared, DATE, { ownEmployeeId: null })
    for (const person of list.groups.flatMap(group => group.people)) {
      expect(person.items).toEqual(dayListItems(read(person.employeeId, DATE)))
    }
    expect(dayListItems(read(9, DATE)).map(item => (item.kind === 'text' ? item.text : item.kind))).toEqual(['belegt', 'Elternzeit', 'abwesend'])
    const grid = readFileSync(new URL('../../app/components/plan/PlanGrid.vue', import.meta.url), 'utf8')
    expect(grid).toContain('planCellReader(props.plan)')
  })
})

describe('change marks in the day list (as the table\'s orange frame and its tooltip)', () => {
  const changes = {
    [`1|${DATE}`]: [{ field: 'cell', employeeId: 1, date: DATE, before: '7:00–13:15', after: '11:00–16:00', changedAt: '2026-12-03T08:00:00Z', changedBy: 'Leitung' }],
    [`info1|${DATE}`]: [{ field: 'info1', employeeId: null, date: DATE, before: '', after: 'Fotograf', changedAt: '2026-12-03T08:00:00Z', changedBy: 'Leitung' }],
  } as unknown as MonthPlanDto['changes']

  it('marks a released change for every viewer and says what was there before', () => {
    const list = planDayList(plan({ employees: [column(1, 'Anna', null), column(2, 'Berta', null)], entries: [entry(1, { label: '11:00–16:00' })], changes }), DATE, { ownEmployeeId: 2 })
    const [anna, berta] = list.groups[0]!.people
    expect(anna).toMatchObject({ changed: true, pending: false })
    expect(anna!.changeText).toBe('Freigabe 03.12.2026, 09:00 (Leitung): 7:00–13:15 → 11:00–16:00')
    expect(berta).toMatchObject({ changed: false, pending: false, changeText: undefined })
    expect(list.infoChange.changed).toBe(true)
    expect(list.infoChange.text).toContain('Fotograf')
  })

  it('marks a change not yet released for a plan editor (dashed frame, „Noch nicht freigegeben“)', () => {
    const list = planDayList(plan({
      employees: [column(1, 'Anna', null)],
      admin: { pendingChanges: { [`1|${DATE}`]: { before: '7:00–13:15', after: '8:00–14:00' } } } as unknown as MonthPlanDto['admin'],
    }), DATE, { ownEmployeeId: null })
    expect(list.groups[0]!.people[0]).toMatchObject({ pending: true, changeText: 'Noch nicht freigegeben: 7:00–13:15 → 8:00–14:00' })
    expect(list.infoChange).toEqual({ changed: false, pending: false, text: undefined })
  })
})

describe('„anwesend“ in the day list', () => {
  it('stays empty on a free day nobody works (weekend, holiday, Schließtag), like the table', () => {
    const saturday = '2026-12-05'
    const weekend = plan({
      groups, employees: [column(1, 'Anna', 7)], days: [day(saturday, { isWeekend: true }), day(DATE, { closureLabel: 'Teamtag' })],
      attendance: { 7: { [DATE]: 1 } },
    })
    expect(planDayList(weekend, saturday, { ownEmployeeId: 1 }).groups[0]!.present).toBeNull()
    expect(planDayList(weekend, DATE, { ownEmployeeId: 1 }).groups[0]!.present).toBe(1)
    expect(planDayList(plan({ groups, employees: [column(1, 'Anna', 7)] }), DATE, { ownEmployeeId: 1 }).groups[0]!.present).toBe(0)
  })
})

describe('changing the day in the day list', () => {
  it('stays in the month, and crosses into the next or previous month at its ends', () => {
    expect(dayStep('2026-12-04', 1)).toEqual({ year: 2026, month: 12, date: '2026-12-05' })
    expect(dayStep('2026-12-31', 1)).toEqual({ year: 2027, month: 1, date: '2027-01-01' })
    expect(dayStep('2026-12-01', -1)).toEqual({ year: 2026, month: 11, date: '2026-11-30' })
  })

  it('reads a swipe: a clear sideways move left = next day, right = previous day, else nothing', () => {
    expect(swipeStep(-80, 10)).toBe(1)
    expect(swipeStep(90, -5)).toBe(-1)
    expect(swipeStep(30, 0)).toBe(0)
    expect(swipeStep(-80, 70)).toBe(0)
  })

  it('ignores a touch starting at the screen\'s edge (the iPhone\'s back gesture)', () => {
    expect(startsAtScreenEdge(10, 390)).toBe(true)
    expect(startsAtScreenEdge(380, 390)).toBe(true)
    expect(startsAtScreenEdge(200, 390)).toBe(false)
  })
})

describe('„Tagesliste / Tabelle“ on phones', () => {
  it('shows the list to readers and the table to plan editors until one is chosen on the device', () => {
    expect(planViewMode(null, false)).toBe('list')
    expect(planViewMode(null, true)).toBe('table')
    expect(planViewMode('list', true)).toBe('list')
    expect(planViewMode('table', false)).toBe('table')
    expect(planViewMode('nonsense', true)).toBe('table')
  })

  it('remembers the choice per device and survives storage that throws', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) }
    Object.assign(globalThis, { localStorage: storage })
    writePlanView('list')
    expect(readPlanView()).toBe('list')
    Object.assign(globalThis, { localStorage: { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } } })
    expect(readPlanView()).toBeNull()
    expect(() => writePlanView('table')).not.toThrow()
  })
})
