import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { dutiesInCells, monthCells } from '../../app/utils/clearDuties'
import { isClearableDuty } from '../../shared/domain/clearDuties'
import type { CodeKey, EntryKind } from '../../shared/domain/types'
import type { EmployeeColumnDto, EntryDto, MonthPlanDto } from '../../shared/types/api'

/** The parts of a month plan the helpers read (the rest is not looked at). */
function plan(values: Partial<MonthPlanDto>): MonthPlanDto {
  return {
    facilityId: 1, employees: [], entries: [], groups: [], admin: null,
    days: ['2026-12-01', '2026-12-02', '2026-12-03'].map(date => ({ date })),
    ...values,
  } as MonthPlanDto
}
const column = (id: number, groupId: number | null = null, helpFrom: string | null = null): EmployeeColumnDto =>
  ({ id, name: `P${id}`, shortName: `P${id}`, helpFrom, groupId }) as EmployeeColumnDto
let nextId = 1
const entry = (employeeId: number, date: string, kind: EntryKind, codeKey: CodeKey | null = null, helpFacilityId: number | null = null): EntryDto => ({
  id: nextId++, employeeId, date, kind, templateId: null, codeId: codeKey ? 1 : null, codeKey, creditMode: 'timed', start: null, end: null,
  breakStart: null, breakEnd: null, countsAsStaff: true, note: null, helpFacilityId, groupId: null, homeOffice: false, label: '', shortLabel: null,
  color: 'neutral',
} as EntryDto)

describe('what „Nur Dienste löschen“ removes', () => {
  it('takes shifts, special shifts, breaks, VZ and Büro, nothing else', () => {
    for (const kind of ['shift', 'special', 'break'] as const) expect(isClearableDuty({ kind, codeKey: null })).toBe(true)
    expect(isClearableDuty({ kind: 'code', codeKey: 'prep_time' })).toBe(true)
    expect(isClearableDuty({ kind: 'code', codeKey: 'office' })).toBe(true)
    const kept: CodeKey[] = ['vacation', 'special_leave', 'sick', 'child_sick', 'maternity', 'employment_ban', 'training', 'school', 'other',
      'doctor', 'holiday', 'closure_day', 'overtime_off']
    for (const codeKey of kept) expect(isClearableDuty({ kind: 'code', codeKey })).toBe(false)
    // A masked private day („abwesend“: no code key) stays too.
    expect(isClearableDuty({ kind: 'code', codeKey: null })).toBe(false)
  })
})

describe('the cells and the count for the question', () => {
  const today = '2026-12-02'

  it('counts the duties of the cells, says how many lie before today and sends only cells with duties', () => {
    const shown = plan({
      employees: [column(1), column(2)],
      entries: [
        entry(1, '2026-12-01', 'shift'), entry(1, '2026-12-01', 'code', 'prep_time'), entry(1, '2026-12-01', 'code', 'doctor'),
        entry(1, '2026-12-02', 'code', 'vacation'), entry(2, '2026-12-02', 'special'), entry(2, '2026-12-03', 'break'),
      ],
    })
    const cells = [{ employeeId: 1, date: '2026-12-01' }, { employeeId: 1, date: '2026-12-02' }, { employeeId: 2, date: '2026-12-02' },
      { employeeId: 2, date: '2026-12-03' }, { employeeId: 2, date: '2026-12-03' }]
    expect(dutiesInCells(shown, cells, today)).toEqual({
      cells: [{ employeeId: 1, date: '2026-12-01' }, { employeeId: 2, date: '2026-12-02' }, { employeeId: 2, date: '2026-12-03' }],
      count: 4, past: 2,
    })
  })

  it('leaves out a masked private day, a help-out day elsewhere and a helper\'s day in another plan', () => {
    const shown = plan({
      employees: [column(1), column(2), column(3, null, 'Krippe')],
      entries: [
        entry(1, '2026-12-01', 'code', null), entry(1, '2026-12-01', 'shift'),
        entry(2, '2026-12-01', 'shift', null, 2),
        entry(3, '2026-12-02', 'shift', null, 1),
      ],
      admin: { helperBusy: { 3: ['2026-12-01'] } } as unknown as MonthPlanDto['admin'],
    })
    const cells = monthCells(shown, null)
    expect(cells).toHaveLength(9)
    expect(dutiesInCells(shown, cells, today)).toEqual({ cells: [{ employeeId: 3, date: '2026-12-02' }], count: 1, past: 0 })
  })

  it('takes the whole shown month: with a chosen group its block, the Springer and the helpers', () => {
    const shown = plan({
      employees: [column(1, 7), column(2, 8), column(3), column(4, null, 'Krippe')],
      groups: [{ id: 7, name: 'Mäuse' }, { id: 8, name: 'Bären' }] as MonthPlanDto['groups'],
    })
    expect(new Set(monthCells(shown, null).map(cell => cell.employeeId))).toEqual(new Set([1, 2, 3, 4]))
    expect(new Set(monthCells(shown, 7).map(cell => cell.employeeId))).toEqual(new Set([1, 3, 4]))
  })

  it('with a chosen group counts only the duties counting for it; a break goes once no work is left in the cell', () => {
    const forGroup = (employeeId: number, date: string, kind: EntryKind, groupId: number | null, codeKey: CodeKey | null = null) =>
      ({ ...entry(employeeId, date, kind, codeKey, employeeId === 4 ? 1 : null), groupId })
    const shown = plan({
      employees: [column(1, 7), column(3), column(4, null, 'Krippe')],
      groups: [{ id: 7, name: 'Mäuse' }, { id: 8, name: 'Bären' }] as MonthPlanDto['groups'],
      entries: [
        forGroup(1, '2026-12-01', 'shift', null), forGroup(1, '2026-12-02', 'special', 8),
        forGroup(1, '2026-12-03', 'shift', null), forGroup(1, '2026-12-03', 'code', 8, 'office'),
        forGroup(3, '2026-12-01', 'shift', 7), forGroup(3, '2026-12-01', 'break', null),
        forGroup(3, '2026-12-02', 'shift', 7), forGroup(3, '2026-12-02', 'special', 8), forGroup(3, '2026-12-02', 'break', null),
        forGroup(4, '2026-12-01', 'shift', 7), forGroup(4, '2026-12-02', 'shift', null),
      ],
    })
    expect(dutiesInCells(shown, monthCells(shown, 7), today, 7)).toEqual({
      cells: [
        { employeeId: 1, date: '2026-12-01' }, { employeeId: 1, date: '2026-12-03' },
        { employeeId: 3, date: '2026-12-01' }, { employeeId: 3, date: '2026-12-02' }, { employeeId: 4, date: '2026-12-01' },
      ],
      count: 6, past: 4,
    })
  })
})

describe('the question', () => {
  it('names the range, the number of duties, those before today and what stays', () => {
    expect(de.plan.clearDutiesConfirm(de.plan.clearDutiesMonth('Dezember', 2026, 'Mäuse'), 84, 12)).toBe(
      'Im Dezember 2026 (Gruppe Mäuse) 84 Dienste löschen (davon 12 vor heute)? Urlaub, Krank, Fortbildung, Schließtage und andere Abwesenheiten bleiben.',
    )
    expect(de.plan.clearDutiesConfirm(de.plan.clearDutiesSelection, 1, 0)).toBe(
      'In den ausgewählten Zellen 1 Dienst löschen? Urlaub, Krank, Fortbildung, Schließtage und andere Abwesenheiten bleiben.',
    )
    expect(de.plan.clearDutiesNone(de.plan.clearDutiesMonth('Dezember', 2026, null))).toBe('Im Dezember 2026 sind keine Dienste eingetragen.')
    expect(de.plan.clearDutiesDone(84)).toBe('84 Dienste gelöscht')
    expect(de.plan.clearDutiesTooMany(2000)).toBe('Zu viele Zellen auf einmal (mehr als 2000) – bitte eine Gruppe wählen oder einen Bereich markieren.')
  })
})
