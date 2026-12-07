import { describe, expect, it } from 'vitest'
import type { CodeDto, TemplateDto, WeekTemplateEntryDto, WeekTemplateStaffDto } from '../../shared/types/api'
import { formatDuration } from '../../shared/domain/time'
import { BW_RULES } from '../../shared/domain/holidays'
import { dailyTarget, type EmploymentInfo } from '../../shared/domain/targets'
import { de } from '../../app/locales/de'
import {
  enterIntoTemplateCells, hoursDifferenceTone, templateCellHours, templateDayHours, templateDayTitle, templateHoursLine, templatePersonHours,
  templateHoursView, templateTotalMinutes, templateTypicalDayTarget, templateWeekdayTarget, templateWeeklyMinutes, type TemplateCell,
} from '../../app/utils/weekTemplateEditor'

const code = (id: number, key: CodeDto['key'], label: string, color: CodeDto['color']): CodeDto =>
  ({ id, key, label, color, creditMode: 'timed', requiresTimes: true, sortOrder: id })
const shift = (id: number, shortLabel: string, start: number, end: number, breakStart: number | null = null, breakEnd: number | null = null): TemplateDto =>
  ({ id, shortLabel, label: shortLabel, start, end, breakStart, breakEnd, countsAsStaff: true, pairsWithPrepTime: false, homeOffice: false, sortOrder: id })
const context = {
  templates: [shift(1, 'F1', 420, 795), shift(2, 'M', 465, 960, 700, 730)],
  codes: [code(11, 'office', 'Büro', 'yellow'), code(12, 'prep_time', 'VZ', 'green')],
}
const person = (id: number, name: string, weeklyMinutes: number | null, workdays = 0b0011111): WeekTemplateStaffDto =>
  ({ id, name, shortName: name.slice(0, 2), groupId: null, weeklyMinutes, workdays })
const anna = person(1, 'Anna', 39 * 60)
const berta = person(2, 'Berta', 30 * 60, 0b0001111) // Monday to Thursday
const names = new Map([[1, 'Anna'], [2, 'Berta'], [3, 'Ohne']])
const week = (employeeId: number, days = [0, 1, 2, 3, 4]): TemplateCell[] => days.map(weekday => ({ employeeId, weekday }))

function enter(entries: WeekTemplateEntryDto[], cells: TemplateCell[], input: Parameters<typeof enterIntoTemplateCells>[2], kind: 'week' | 'day' = 'week') {
  const result = enterIntoTemplateCells(entries, cells, input, context, names, kind)
  if ('error' in result) throw new Error(result.error)
  return result.entries
}

/** Anna: M (7:45–16:00, break 11:40–12:10 = 7:45 h) Monday to Friday; Monday also VZ 8:00–9:00 inside and a 2. Pause. */
function annasWeek() {
  let entries = enter([], week(1), { kind: 'shift', templateId: 2 })
  entries = enter(entries, [{ employeeId: 1, weekday: 0 }], { kind: 'code', codeId: 12, start: 480, end: 540 })
  return enter(entries, [{ employeeId: 1, weekday: 0 }], { kind: 'break', start: 900, end: 915 })
}

describe('the working time of a template day (as the hours account counts it)', () => {
  it('takes off both breaks and counts a VZ inside the duty once', () => {
    const entries = annasWeek()
    expect(templateDayHours(entries, anna, 0)).toEqual({ minutes: 465 - 15, target: 468, free: false, skipped: false })
    expect(templateDayHours(entries, anna, 1)).toEqual({ minutes: 465, target: 468, free: false, skipped: false })
    // A Sonderdienst with its own break and a separate 2. Pause: 8:00–17:00 − 0:30 − 0:15.
    const special = enter([], [{ employeeId: 1, weekday: 2 }], { kind: 'special', start: 480, end: 1020, breakStart: 720, breakEnd: 750 })
    const withSecond = enter(special, [{ employeeId: 1, weekday: 2 }], { kind: 'break', start: 900, end: 915 })
    expect(templateDayHours(withSecond, anna, 2).minutes).toBe(540 - 30 - 15)
  })

  it('credits a whole Büro day with the daily target of the weekday', () => {
    const entries = enter([], [{ employeeId: 2, weekday: 1 }], { kind: 'code', codeId: 11 })
    expect(templateDayHours(entries, berta, 1)).toEqual({ minutes: 450, target: 450, free: false, skipped: false })
  })

  it('marks a weekday the contract has free: target 0, „frei“, and entries there are skipped (never reach the plan)', () => {
    expect(templateDayHours([], berta, 4)).toEqual({ minutes: 0, target: 0, free: true, skipped: false })
    const entries = enter([], [{ employeeId: 2, weekday: 4 }], { kind: 'shift', templateId: 1 })
    expect(templateDayHours(entries, berta, 4)).toEqual({ minutes: 0, target: 0, free: true, skipped: true })
    // Saturday off by contract: never „frei“ (Saturday/Sunday are filled with their times), a duty there counts.
    const saturday = enter([], [{ employeeId: 1, weekday: 5 }], { kind: 'shift', templateId: 1 })
    expect(templateDayHours(saturday, anna, 5)).toEqual({ minutes: 375, target: 0, free: false, skipped: false })
    // Without any contract nothing is filled and no day is called free.
    expect(templateDayHours(entries, person(2, 'Berta', null), 0)).toEqual({ minutes: 0, target: 0, free: false, skipped: false })
    expect(templateDayHours(entries, person(2, 'Berta', null), 4)).toEqual({ minutes: 0, target: 0, free: false, skipped: true })
  })

  it('is the base of the weekly sum', () => {
    const entries = annasWeek()
    const days = [0, 1, 2, 3, 4, 5, 6].map(weekday => templateDayHours(entries, anna, weekday).minutes)
    expect(templateWeeklyMinutes(entries, anna)).toBe(days.reduce((a, b) => a + b, 0))
  })
})

describe('the daily target in the template editor (the hours account\'s dailyTarget)', () => {
  it('spreads the weekly hours evenly over the contract days like dailyTarget', () => {
    const info: EmploymentInfo = { hours: [{ validFrom: '2026-01-01', weeklyMinutes: 30 * 60, workdays: 0b0001111 }], leftOn: null, holidays: BW_RULES }
    expect(templateWeekdayTarget(berta, 0)).toBe(dailyTarget(info, '2026-12-07')) // a Monday
    expect(templateWeekdayTarget(berta, 4)).toBe(dailyTarget(info, '2026-12-11')) // a Friday off
    expect(templateWeekdayTarget(anna, 0)).toBe(468)
  })

  it('gives a Tagesvorlage (no weekday stored) the target of a working day of the contract', () => {
    expect(templateTypicalDayTarget(anna)).toBe(468)
    expect(templateTypicalDayTarget(berta)).toBe(450)
    expect(templateTypicalDayTarget(person(4, 'Keine Tage', 600, 0))).toBe(0)
    expect(templateTypicalDayTarget(person(5, 'Ohne', null))).toBe(0)
    // Berta works Monday to Thursday, but the Tagesvorlage's day is never her day off.
    const entries = enter([], [{ employeeId: 2, weekday: 0 }], { kind: 'code', codeId: 11 }, 'day')
    expect(templateDayHours(entries, berta, 0, 'day')).toEqual({ minutes: 450, target: 450, free: false, skipped: false })
  })
})

describe('the line per person: „Arbeitszeit … von …“', () => {
  it('compares a week template with the contract\'s weekly hours', () => {
    const hours = templatePersonHours(annasWeek(), anna)
    expect(hours).toEqual({ planned: 38 * 60 + 30, target: 39 * 60, unplanned: false })
    expect(templateHoursLine(hours)).toEqual({ text: 'Arbeitszeit 38:30 h von 39:00 h', difference: '(−0:30)', tone: 'minus', strong: false })
  })

  it('compares a Tagesvorlage with the daily target', () => {
    // Sonderdienst 7:45–16:30 with break 12:00–12:30: 8:15 h against Anna's 7:48 h.
    const entries = enter([], [{ employeeId: 1, weekday: 0 }], { kind: 'special', start: 465, end: 990, breakStart: 720, breakEnd: 750 }, 'day')
    const hours = templatePersonHours(entries, anna, 'day')
    expect(hours).toEqual({ planned: 495, target: 468, unplanned: false })
    expect(templateHoursLine(hours)).toEqual({ text: 'Arbeitszeit 8:15 h von 7:48 h', difference: '(+0:27)', tone: 'plus', strong: false })
  })

  it('compares a Tagesvorlage only for the people planned in it: the others get „–“, no red line', () => {
    // Teamtag: only Anna is planned; Berta is not touched when it is inserted, so no shortfall is shown for her.
    const entries = enter([], [{ employeeId: 1, weekday: 0 }], { kind: 'special', start: 465, end: 990, breakStart: 720, breakEnd: 750 }, 'day')
    expect(templatePersonHours(entries, berta, 'day')).toEqual({ planned: 0, target: null, unplanned: true })
    expect(templateHoursLine(templatePersonHours(entries, berta, 'day'))).toEqual({ text: '–', difference: null, tone: 'even', strong: false })
    expect(templatePersonHours(entries, anna, 'day').unplanned).toBe(false)
    // In a week template everyone shown is compared, also without entries (the week is filled for them).
    expect(templateHoursLine(templatePersonHours(entries, berta))).toMatchObject({ text: 'Arbeitszeit 0:00 h von 30:00 h', difference: '(−30:00)', strong: true })
  })

  it('compares a week with the sum of the rounded daily targets, like the hours account', () => {
    // 19:30 h on 4 days: 293 min a day (rounded), 1172 a week in the hours account – four whole Büro days are even.
    const dora = person(4, 'Dora', 19 * 60 + 30, 0b0001111)
    const office = enter([], week(4, [0, 1, 2, 3]), { kind: 'code', codeId: 11 })
    expect(templatePersonHours(office, dora)).toEqual({ planned: 4 * 293, target: 4 * 293, unplanned: false })
    expect(templateHoursLine(templatePersonHours(office, dora)).difference).toBe('(±0:00)')
    expect(templatePersonHours([], anna).target).toBe(5 * 468)
  })

  it('names no target without contract hours', () => {
    const hours = templatePersonHours([], person(3, 'Ohne', null))
    expect(hours).toEqual({ planned: 0, target: null, unplanned: false })
    expect(templateHoursLine(hours)).toEqual({ text: 'Arbeitszeit 0:00 h', difference: null, tone: 'even', strong: false })
    expect(templatePersonHours([], person(3, 'Ohne', null), 'day')).toEqual({ planned: 0, target: null, unplanned: true })
  })

  it('colours the difference: plus green, minus red, more than one hour also bold', () => {
    expect(hoursDifferenceTone(0)).toEqual({ tone: 'even', strong: false })
    expect(hoursDifferenceTone(30)).toEqual({ tone: 'plus', strong: false })
    expect(hoursDifferenceTone(-30)).toEqual({ tone: 'minus', strong: false })
    expect(hoursDifferenceTone(60)).toEqual({ tone: 'plus', strong: false })
    expect(hoursDifferenceTone(-60)).toEqual({ tone: 'minus', strong: false })
    expect(hoursDifferenceTone(61)).toEqual({ tone: 'plus', strong: true })
    expect(hoursDifferenceTone(-61)).toEqual({ tone: 'minus', strong: true })
    expect(templateHoursLine({ planned: 2340, target: 2340, unplanned: false })).toEqual({ text: 'Arbeitszeit 39:00 h von 39:00 h', difference: '(±0:00)', tone: 'even', strong: false })
  })
})

describe('the tooltip of a cell', () => {
  it('names the day\'s working time with its target', () => {
    expect(templateDayTitle({ minutes: 465, target: 468, free: false, skipped: false }, true, true)).toBe('Arbeitszeit 7:45 h von 7:48 h')
    expect(templateDayTitle({ minutes: 375, target: 0, free: true, skipped: false }, true, true)).toBe('Arbeitszeit 6:15 h')
  })

  it('says nothing for an empty or skipped day (the day-off hint explains it) and names a missing contract', () => {
    expect(templateDayTitle({ minutes: 0, target: 468, free: false, skipped: false }, false, true)).toBeNull()
    expect(templateDayTitle({ minutes: 0, target: 0, free: true, skipped: true }, true, true)).toBeNull()
    expect(templateDayTitle({ minutes: 0, target: 0, free: false, skipped: true }, true, false)).toBe(de.weekTemplates.editor.noContract)
  })
})

describe('the row „Gesamt“', () => {
  it('adds up everyone shown', () => {
    const entries = enter(annasWeek(), week(2, [0, 1, 2, 3]), { kind: 'shift', templateId: 1 })
    expect(templateTotalMinutes(entries, [anna, berta])).toBe(2310 + 4 * 375)
    expect(templateTotalMinutes(entries, [berta])).toBe(4 * 375)
    expect(templateTotalMinutes(entries, [])).toBe(0)
    expect(de.weekTemplates.editor.total(formatDuration(245 * 60))).toBe('Gesamt 245:00 h')
  })
})

describe('a cell of the grid: „frei“ and its tooltip', () => {
  it('shows „frei“ only in an empty cell of a weekday (Mo–Fr) the contract has free', () => {
    expect(templateCellHours([], berta, 4)).toEqual({ showsFree: true, title: null })
    // A skipped entry on the weekday off: no „frei“ label (the cell is grey, its hint explains it).
    const skipped = enter([], [{ employeeId: 2, weekday: 4 }], { kind: 'shift', templateId: 1 })
    expect(templateCellHours(skipped, berta, 4)).toEqual({ showsFree: false, title: null })
    // Saturday/Sunday: never „frei“; a duty there names its time without target.
    expect(templateCellHours([], anna, 5).showsFree).toBe(false)
    expect(templateCellHours([], anna, 6).showsFree).toBe(false)
    const saturday = enter([], [{ employeeId: 1, weekday: 5 }], { kind: 'shift', templateId: 1 })
    expect(templateCellHours(saturday, anna, 5)).toEqual({ showsFree: false, title: 'Arbeitszeit 6:15 h' })
    // A working day: the time against the daily target; a Tagesvorlage's day is never „frei“.
    expect(templateCellHours(annasWeek(), anna, 1)).toEqual({ showsFree: false, title: 'Arbeitszeit 7:45 h von 7:48 h' })
    expect(templateCellHours([], berta, 0, 'day').showsFree).toBe(false)
    expect(templateCellHours(skipped, person(2, 'Berta', null), 4)).toEqual({ showsFree: false, title: de.weekTemplates.editor.noContract })
  })
})

describe('the hours of the editor follow the draft (live, unsaved changes included)', () => {
  it('gives each person shown a line and the total, recomputed from whatever entries it gets', () => {
    let draft = annasWeek()
    const before = templateHoursView(draft, [anna, berta])
    expect(before.rows.map(row => [row.person.name, row.line.text, row.line.difference])).toEqual([
      ['Anna', 'Arbeitszeit 38:30 h von 39:00 h', '(−0:30)'],
      ['Berta', 'Arbeitszeit 0:00 h von 30:00 h', '(−30:00)'],
    ])
    expect(before.total).toBe(2310)
    // An unsaved edit: a further 2. Pause on Anna's Tuesday changes her line and the total at once.
    draft = enter(draft, [{ employeeId: 1, weekday: 1 }], { kind: 'break', start: 900, end: 930 })
    const after = templateHoursView(draft, [anna, berta])
    expect(after.rows[0]!.line).toMatchObject({ text: 'Arbeitszeit 38:00 h von 39:00 h', difference: '(−1:00)', tone: 'minus', strong: false })
    expect(after.total).toBe(2280)
    // Another scope („Für“) shows other people: only they count.
    expect(templateHoursView(draft, [berta])).toMatchObject({ rows: [{ person: berta }], total: 0 })
  })

  it('counts a Tagesvorlage per person, the unplanned ones with „–“', () => {
    const entries = enter([], [{ employeeId: 1, weekday: 0 }], { kind: 'special', start: 465, end: 990, breakStart: 720, breakEnd: 750 }, 'day')
    const view = templateHoursView(entries, [anna, berta], 'day')
    expect(view.rows.map(row => row.line.text)).toEqual(['Arbeitszeit 8:15 h von 7:48 h', '–'])
    expect(view.total).toBe(495)
  })
})
