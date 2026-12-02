import { describe, expect, it } from 'vitest'
import { BW_RULES } from '../../shared/domain/holidays'
import type { OpeningHours } from '../../shared/domain/openingHours'
import type { EmploymentInfo } from '../../shared/domain/targets'
import type { DomainEntry } from '../../shared/domain/types'
import { coverageWarnings, dayWarnings, type CoverageDuty, type CoverageRule, type EmployeeDay } from '../../shared/domain/warnings'
import { templateCoverageWarnings, type TemplateCoverageEntry } from '../../shared/domain/weekTemplates'
import { code, shift, special } from '../helpers/entries'

/** „Zeitraum besetzt“: at every moment of [start, end) at least minCount people in the house, whatever their duty. */
const date = '2026-10-06'
const info: EmploymentInfo = { hours: [{ weeklyMinutes: 2340, validFrom: '2026-01-01' }], leftOn: null, holidays: BW_RULES }
// Mittagsdienst 12:30–13:15, two people.
const lunch: CoverageRule = { id: 7, label: 'Mittagsdienst', start: 750, end: 795, minCount: 2, mode: 'span' }
const duties = (...entries: DomainEntry[]): CoverageDuty[] => entries.map(entry => ({ entry, groupId: null }))
const check = (entries: CoverageDuty[], rule: CoverageRule = lunch) => coverageWarnings(date, entries, [rule])

describe('coverage rule mode „Zeitraum besetzt“ (span)', () => {
  it('counts full-day shifts that start and end outside the span', () => {
    expect(check(duties(shift(1, date, 465, 960), special(2, date, 420, 1020)))).toEqual([])
  })

  it('reports the minimum over the span and the first weakest sub-span', () => {
    // A 7:45–16:00, B 7:00–12:50: from 12:50 only A is there.
    expect(check(duties(shift(1, date, 465, 960), shift(2, date, 420, 770)))).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 1, required: 2, gap: { start: 770, end: 795 } },
    ])
  })

  it('reports nobody over the whole span as 0 with the whole span as gap', () => {
    expect(check([])).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 0, required: 2, gap: { start: 750, end: 795 } },
    ])
  })

  it('takes the first maximal interval of the minimum when there are several', () => {
    // A all day; B 12:30–12:40 and 12:50–13:15: alone 12:40–12:50 only.
    const entries = duties(shift(1, date, 465, 960), shift(2, date, 750, 760), shift(2, date, 770, 795))
    expect(check(entries)[0]).toMatchObject({ found: 1, gap: { start: 760, end: 770 } })
    // B also leaves 13:05–13:10: the first gap still wins.
    const twoGaps = duties(shift(1, date, 465, 960), shift(2, date, 750, 760), shift(2, date, 770, 785), shift(2, date, 790, 795))
    expect(check(twoGaps)[0]).toMatchObject({ found: 1, gap: { start: 760, end: 770 } })
  })

  it('does not count a person during her break (the break of the entry)', () => {
    expect(check(duties(shift(1, date, 465, 960), shift(2, date, 420, 900, 760, 790)))).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 1, required: 2, gap: { start: 760, end: 790 } },
    ])
  })

  it('does not count a person during an additional break entry', () => {
    const extraBreak: DomainEntry = { ...shift(2, date, 780, 795), kind: 'break', countsAsStaff: false }
    expect(check(duties(shift(1, date, 465, 960), shift(2, date, 420, 900), extraBreak))[0])
      .toMatchObject({ found: 1, gap: { start: 780, end: 795 } })
  })

  it('does not count a person during a timed code inside the shift (VZ, Arzt, Überstundenfrei)', () => {
    for (const key of ['prep_time', 'doctor', 'overtime_off'] as const) {
      const entries = duties(shift(1, date, 465, 960), shift(2, date, 420, 900), code(2, date, key, key === 'overtime_off' ? 'none' : 'timed', 750, 765))
      expect(check(entries)[0]).toMatchObject({ found: 1, gap: { start: 750, end: 765 } })
    }
  })

  it('counts the shift of a day with a Fortbildung with times outside the span (only its own time is away)', () => {
    const entries = duties(shift(1, date, 465, 960), code(2, date, 'training', 'daily_target', 480, 720), shift(2, date, 720, 960))
    expect(check(entries)).toEqual([])
    const during = duties(shift(1, date, 465, 960), shift(2, date, 420, 960), code(2, date, 'training', 'daily_target', 780, 960))
    expect(check(during)[0]).toMatchObject({ found: 1, gap: { start: 780, end: 795 } })
  })

  it('counts a handover (A until 13:00, B from 13:00) as one person all the time', () => {
    const rule = { ...lunch, minCount: 1 }
    expect(check(duties(shift(1, date, 420, 780), shift(2, date, 780, 1020)), rule)).toEqual([])
    expect(check(duties(shift(1, date, 420, 780), shift(2, date, 780, 1020)), lunch)[0])
      .toMatchObject({ found: 1, gap: { start: 750, end: 795 } })
  })

  it('counts a person once at a moment even with two overlapping entries', () => {
    expect(check(duties(shift(1, date, 420, 800), special(1, date, 700, 900)))[0])
      .toMatchObject({ found: 1, gap: { start: 750, end: 795 } })
  })

  it('never counts a Haushaltskraft (not counting as staff), home office or a code', () => {
    const household = shift(2, date, 420, 1020, null, null, { countsAsStaff: false })
    const home = shift(3, date, 420, 1020, null, null, { homeOffice: true })
    const office = code(4, date, 'office', 'timed', 420, 1020)
    expect(check(duties(shift(1, date, 420, 1020), household, home, office))[0])
      .toMatchObject({ found: 1, gap: { start: 750, end: 795 } })
  })

  it('counts for a group rule only the duties whose effective group it is', () => {
    const rule: CoverageRule = { ...lunch, minCount: 1, groupId: 10, groupName: 'Käfer' }
    const other: CoverageDuty[] = [{ entry: shift(1, date, 420, 1020), groupId: 11 }]
    expect(check(other, rule)).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 0, required: 1, groupName: 'Käfer', gap: { start: 750, end: 795 } },
    ])
    expect(check([{ entry: shift(1, date, 420, 1020), groupId: 10 }], rule)).toEqual([])
  })

  it('treats the span as half-open: a duty ending at its start or starting at its end does not count', () => {
    const rule = { ...lunch, minCount: 1 }
    expect(check(duties(shift(1, date, 420, 750), shift(2, date, 795, 1020)), rule)).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 0, required: 1, gap: { start: 750, end: 795 } },
    ])
    // A duty of exactly the span covers it.
    expect(check(duties(shift(1, date, 750, 795)), rule)).toEqual([])
  })

  it('clips breaks and codes that cross an edge of the span', () => {
    const rule = { ...lunch, minCount: 1 }
    // Break 12:20–12:40 for the span 12:30–13:15: away 12:30–12:40.
    expect(check(duties(shift(1, date, 420, 960, 740, 760)), rule)[0]).toMatchObject({ found: 0, gap: { start: 750, end: 760 } })
    // Arzt 13:00–14:00: away 13:00–13:15.
    expect(check(duties(shift(1, date, 420, 960), code(1, date, 'doctor', 'timed', 780, 840)), rule)[0])
      .toMatchObject({ found: 0, gap: { start: 780, end: 795 } })
    // A break wholly outside the span changes nothing.
    expect(check(duties(shift(1, date, 420, 960, 690, 720)), rule)).toEqual([])
  })

  it('never counts a duty without times (a shift without times, a whole Büro day)', () => {
    const rule = { ...lunch, minCount: 1 }
    const untimed = { ...shift(1, date, 0, 0), start: null, end: null }
    expect(check(duties(untimed, code(2, date, 'office', 'timed')), rule)).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 0, required: 1, gap: { start: 750, end: 795 } },
    ])
  })

  it('skips a span rule without an end (or with the end before the start): the settings refuse it', () => {
    expect(check([], { ...lunch, end: null })).toEqual([])
    expect(check([], { ...lunch, end: 700 })).toEqual([])
  })

  it('leaves the exact mode unchanged: a full-day shift does not count, no gap key', () => {
    const exact: CoverageRule = { ...lunch, mode: 'exact' }
    const [warning] = check(duties(shift(1, date, 465, 960), shift(2, date, 750, 795)), exact)
    expect(warning).toStrictEqual({ type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 1, required: 2 })
    const missing: CoverageRule = { id: 7, label: 'Mittagsdienst', start: 750, end: 795, minCount: 2 }
    expect(check(duties(shift(1, date, 465, 960)), missing)[0]).toStrictEqual(
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 0, required: 2 },
    )
  })

  it('in the plan: skips a closed weekday, leaves out entered long absences, counts helpers', () => {
    const member = (employeeId: number, entries: DomainEntry[], extra: Partial<EmployeeDay> = {}): EmployeeDay =>
      ({ employeeId, groupId: null, info, entries, ...extra })
    const day = (employees: EmployeeDay[], hours?: OpeningHours) => dayWarnings(
      date, employees, [lunch], false, BW_RULES, { facility: hours ?? null, groups: [] },
    ).filter(warning => warning.type === 'coverage')
    const absent = member(2, [shift(2, date, 420, 1020)], { longAbsence: 'stored' })
    expect(day([member(1, [shift(1, date, 420, 1020)]), absent])).toEqual([
      { type: 'coverage', date, ruleId: 7, label: 'Mittagsdienst', found: 1, required: 2, gap: { start: 750, end: 795 } },
    ])
    const helper = member(3, [shift(3, date, 420, 1020)], { coverageOnly: true })
    expect(day([member(1, [shift(1, date, 420, 1020)]), helper])).toEqual([])
    const closed = { open: null, close: null, closed: true }
    // 2026-10-06 is a Tuesday.
    const tuesdayClosed: OpeningHours = { days: [{ open: 420, close: 1020, closed: false }, closed], minAtOpening: 0, minAtClosing: 0 }
    expect(day([], tuesdayClosed)).toEqual([])
  })

  it('checks a week template the same way', () => {
    const at = (entry: DomainEntry, weekday: number): TemplateCoverageEntry => ({ ...entry, date: '', weekday })
    const entries = [at(shift(1, '', 465, 960), 0), at(shift(2, '', 420, 770), 0), at(shift(1, '', 465, 960), 1), at(shift(2, '', 420, 960), 1)]
    const result = templateCoverageWarnings(entries, () => null, [{ ...lunch, weekdays: 3 }], { facility: null, groups: [] })
    expect(result.map(({ weekday, warning }) => ({ weekday, ...warning }))).toEqual([
      { weekday: 0, type: 'coverage', date: '2024-01-08', ruleId: 7, label: 'Mittagsdienst', found: 1, required: 2, gap: { start: 770, end: 795 } },
    ])
  })
})
