import { describe, expect, it } from 'vitest'
import type { CodeDto, EntryDto } from '../../shared/types/api'
import { de } from '../../app/locales/de'
import {
  allowsFullDay, cellSecondBreak, secondBreakChange, secondBreakInput, timeEntryInput, type TimeEntryForm,
} from '../../app/utils/timeEntry'

const office: CodeDto = { id: 6, key: 'office', label: 'Büro', color: 'yellow', creditMode: 'timed', requiresTimes: true, sortOrder: 5 }
const training: CodeDto = { id: 4, key: 'training', label: 'Fortbildung', color: 'gray', creditMode: 'daily_target', requiresTimes: true, sortOrder: 7 }
const form = (values: Partial<TimeEntryForm> = {}): TimeEntryForm => ({
  start: '', end: '', breakStart: '', breakEnd: '', note: '', homeOffice: false, ...values,
})

describe('the entry typed into the dialog for a special shift or a code with times', () => {
  it('sends the typed times of a timed code', () => {
    expect(timeEntryInput(form({ start: '8:00', end: '12:00', homeOffice: true }), office)).toEqual({
      entry: { kind: 'code', codeId: 6, start: 480, end: 720, breakStart: null, breakEnd: null, note: null, homeOffice: true },
    })
  })
  it('sends a timed code without times as a whole day (Büro ganzer Tag), with or without home office', () => {
    expect(timeEntryInput(form({ note: ' Elternabend ' }), office)).toEqual({
      entry: { kind: 'code', codeId: 6, note: 'Elternabend', homeOffice: false },
    })
    expect(timeEntryInput(form({ homeOffice: true }), office)).toEqual({
      entry: { kind: 'code', codeId: 6, note: null, homeOffice: true },
    })
  })
  it('allows a whole day only for timed codes, not for a special shift or another code', () => {
    expect(allowsFullDay(office)).toBe(true)
    expect(allowsFullDay(null)).toBe(false)
    expect(allowsFullDay(training)).toBe(false)
    expect(timeEntryInput(form(), null)).toEqual({ error: de.spanErrors.missing_times })
    expect(timeEntryInput(form(), training)).toEqual({ error: de.spanErrors.missing_times })
  })
  it('refuses a break on a whole day and a half-filled time', () => {
    expect(timeEntryInput(form({ breakStart: '12:00', breakEnd: '12:30' }), office)).toEqual({ error: de.modal.fullDayNoBreak })
    expect(timeEntryInput(form({ start: '8:00' }), office)).toEqual({ error: de.spanErrors.missing_times })
  })
  it('refuses unreadable times and a break outside the times', () => {
    expect(timeEntryInput(form({ start: 'acht', end: '12:00' }), office)).toEqual({ error: de.common.invalidTime })
    expect(timeEntryInput(form({ start: '8:00', end: '12:00', breakStart: '13:00', breakEnd: '13:30' }), null))
      .toEqual({ error: de.spanErrors.break_outside })
  })
})

describe('the „2. Pause“ of the entry dialogs', () => {
  const span = { start: 585, end: 1140, breakStart: 630, breakEnd: 645 }
  it('sends a second break with the entry', () => {
    expect(timeEntryInput(form({ start: '9:45', end: '19', breakStart: '10:30', breakEnd: '10:45', break2Start: '12:15', break2End: '13' }), office)).toEqual({
      entry: { kind: 'code', codeId: 6, start: 585, end: 1140, breakStart: 630, breakEnd: 645, secondBreak: { start: 735, end: 780 }, note: null, homeOffice: false },
    })
    expect(timeEntryInput(form({ start: '9:45', end: '19', break2Start: ' ', break2End: '' }), null)).toEqual({
      entry: { kind: 'special', start: 585, end: 1140, breakStart: null, breakEnd: null, note: null, homeOffice: false },
    })
  })
  it('refuses a second break on a whole day, half filled, outside the times or overlapping the first', () => {
    expect(timeEntryInput(form({ break2Start: '12:00', break2End: '12:30' }), office)).toEqual({ error: de.modal.fullDayNoBreak })
    const typed = (break2Start: string, break2End: string) =>
      timeEntryInput(form({ start: '9:45', end: '19', breakStart: '10:30', breakEnd: '10:45', break2Start, break2End }), null)
    expect(typed('12:15', '')).toEqual({ error: de.spanErrors.incomplete_second_break })
    expect(typed('12:15', 'zwölf')).toEqual({ error: de.common.invalidTime })
    expect(typed('18:45', '19:15')).toEqual({ error: de.spanErrors.second_break_outside })
    expect(typed('10:40', '11')).toEqual({ error: de.spanErrors.breaks_overlap })
  })
  it('reads the typed second break on its own (the edit dialogs)', () => {
    expect(secondBreakInput('12:15', '13', span)).toEqual({ value: { start: 735, end: 780 } })
    expect(secondBreakInput('', ' ', span)).toEqual({ value: null })
    expect(secondBreakInput('', '13', span)).toEqual({ error: de.spanErrors.incomplete_second_break })
    expect(secondBreakInput('12:17', '13', span)).toEqual({ error: de.spanErrors.not_on_grid })
    expect(secondBreakInput('x', '13', span)).toEqual({ error: de.common.invalidTime })
  })
  it('sends only a changed second break: new times, null to delete, nothing when unchanged', () => {
    const loaded = { start: 735, end: 780 }
    expect(secondBreakChange(null, null)).toBeUndefined()
    expect(secondBreakChange(null, loaded)).toBeNull()
    expect(secondBreakChange({ start: 735, end: 780 }, loaded)).toBeUndefined()
    expect(secondBreakChange({ start: 720, end: 780 }, loaded)).toEqual({ start: 720, end: 780 })
    expect(secondBreakChange({ start: 720, end: 780 }, null)).toEqual({ start: 720, end: 780 })
  })
  it('opens the edit dialog with the cell\'s separate break inside the duty as „2. Pause“', () => {
    const entry = (id: number, values: Partial<EntryDto>) => ({
      id, employeeId: 1, date: '2026-10-06', kind: 'special', codeKey: null, creditMode: 'timed', start: null, end: null,
      breakStart: null, breakEnd: null, countsAsStaff: true, ...values,
    }) as EntryDto
    const duty = entry(1, { start: 585, end: 1140, breakStart: 630, breakEnd: 645 })
    const pause = (id: number, start: number, end: number, values: Partial<EntryDto> = {}) =>
      entry(id, { kind: 'break', start, end, countsAsStaff: false, ...values })
    const plan = [duty, pause(2, 900, 915), pause(3, 735, 780), pause(4, 700, 715, { employeeId: 2 }), pause(5, 700, 715, { date: '2026-10-07' })]
    expect(cellSecondBreak(plan, duty)?.id).toBe(3)
    expect(cellSecondBreak([duty, pause(4, 700, 715, { employeeId: 2 })], duty)).toBeNull()
    expect(cellSecondBreak(plan, plan[2]!)).toBeNull()
  })
})
