import { describe, expect, it } from 'vitest'
import { exceedsMaxDailyWith, secondBreakProblem, workTime } from '../../app/utils/workTime'
import { shift } from '../helpers/entries'

const times = (start: string, end: string, breakStart = '', breakEnd = '') => ({ start, end, breakStart, breakEnd })

describe('workTime', () => {
  it('is null while the input is incomplete or unreadable', () => {
    expect(workTime(times('', ''))).toBeNull()
    expect(workTime(times('7:00', ''))).toBeNull()
    expect(workTime(times('7:00', 'abc'))).toBeNull()
    expect(workTime(times('15:00', '7:00'))).toBeNull()
    expect(workTime(times('7:00', '7:00'))).toBeNull()
    expect(workTime(times('7:00', '15:30', '12:00', ''))).toBeNull()
    expect(workTime(times('7:00', '15:30', '12:00', 'xx'))).toBeNull()
  })

  it('counts presence, working time and the required break', () => {
    expect(workTime(times('7:00', '15:30', '12:00', '12:30'))).toEqual({ present: 510, worked: 480, required: 30, ok: true })
  })

  it('flags a missing break', () => {
    expect(workTime(times('7:00', '15:30'))).toEqual({ present: 510, worked: 510, required: 30, ok: false })
  })

  it('needs no break for a short day', () => {
    expect(workTime(times('8:00', '13:00'))).toEqual({ present: 300, worked: 300, required: 0, ok: true })
  })

  it('does not count a break under 15 minutes', () => {
    expect(workTime(times('7:00', '14:00', '11:00', '11:10')).ok).toBe(false)
  })

  it('takes the second break off the working time and counts both for the legal break', () => {
    // The dialog the user showed: 9:45–19:00 with 10:30–10:45, plus 12:15–13:00 as the second break.
    const second = { ...times('9:45', '19:00', '10:30', '10:45'), break2Start: '12:15', break2End: '13:00' }
    expect(workTime(second)).toEqual({ present: 555, worked: 495, required: 30, ok: true })
    // 20 + 10 minutes: the 10 minutes do not count (§ 4 ArbZG), so the 30 minutes are missing.
    const short = { ...times('7:00', '15:00', '10:00', '10:20'), break2Start: '12:00', break2End: '12:10' }
    expect(workTime(short)).toEqual({ present: 480, worked: 450, required: 30, ok: false })
    // Empty second break fields = none.
    expect(workTime({ ...times('7:00', '15:30', '12:00', '12:30'), break2Start: '', break2End: '' }))
      .toEqual({ present: 510, worked: 480, required: 30, ok: true })
  })

  it('is null while the second break is half filled or unreadable', () => {
    expect(workTime({ ...times('7:00', '15:30'), break2Start: '12:00', break2End: '' })).toBeNull()
    expect(workTime({ ...times('7:00', '15:30'), break2Start: '12:00', break2End: 'xx' })).toBeNull()
  })

  it('is null while the second break lies outside the times, and names that problem', () => {
    const outside = { ...times('7:00', '15:00'), break2Start: '15:00', break2End: '15:30' }
    expect(workTime(outside)).toBeNull()
    expect(secondBreakProblem(outside)).toBe('second_break_outside')
    expect(secondBreakProblem({ ...times('7:00', '15:00'), break2Start: '12:30', break2End: '12:00' })).toBe('second_break_outside')
    expect(secondBreakProblem({ ...times('9:45', '19:00', '10:30', '10:45'), break2Start: '10:40', break2End: '13:00' })).toBe('breaks_overlap')
    expect(exceedsMaxDailyWith({ ...times('6:00', '17:00'), break2Start: '17:00', break2End: '18:00' }, { kind: 'special', creditMode: 'timed', codeKey: null }, [[]])).toBe(false)
    // Nothing to say while it fits, is empty or the times are not complete yet.
    expect(secondBreakProblem({ ...times('7:00', '15:00'), break2Start: '12:00', break2End: '12:30' })).toBeNull()
    expect(secondBreakProblem(times('7:00', '15:00'))).toBeNull()
    expect(secondBreakProblem({ ...times('7:00', ''), break2Start: '15:00', break2End: '15:30' })).toBeNull()
    expect(secondBreakProblem({ ...times('7:00', '15:00'), break2Start: '15:00', break2End: '' })).toBeNull()
  })

  it('is null while the two breaks overlap (they would count twice)', () => {
    expect(workTime({ ...times('9:45', '19:00', '10:30', '10:45'), break2Start: '10:40', break2End: '13:00' })).toBeNull()
    // Touching is fine.
    expect(workTime({ ...times('9:45', '19:00', '10:30', '10:45'), break2Start: '10:45', break2End: '11:00' })?.worked).toBe(525)
  })
})

describe('exceedsMaxDailyWith (§ 3 ArbZG in the entry dialogs)', () => {
  const D = '2026-10-06'
  const special = { kind: 'special', creditMode: 'timed', codeKey: null } as const
  it('counts the typed times with the other entries of the day, breaks left out', () => {
    expect(exceedsMaxDailyWith(times('7:00', '17:00'), special, [[]])).toBe(false)
    expect(exceedsMaxDailyWith(times('7:00', '17:05'), special, [[]])).toBe(true)
    expect(exceedsMaxDailyWith(times('7:00', '17:30', '12:00', '12:30'), special, [[]])).toBe(false)
    const morning = [shift(1, D, 420, 780)]
    expect(exceedsMaxDailyWith(times('14:00', '18:00'), special, [morning])).toBe(false)
    expect(exceedsMaxDailyWith(times('14:00', '18:05'), special, [morning])).toBe(true)
  })
  it('warns when one of several cells would exceed, never for unreadable times', () => {
    expect(exceedsMaxDailyWith(times('14:00', '18:05'), special, [[], [shift(2, D, 420, 780)]])).toBe(true)
    expect(exceedsMaxDailyWith(times('14:00', ''), special, [[shift(2, D, 420, 780)]])).toBe(false)
    expect(exceedsMaxDailyWith(times('7:00', '18:00'), special, [])).toBe(false)
  })
  it('lets a typed Überstundenfrei or break shorten the day', () => {
    const long = [shift(1, D, 420, 1110)]
    expect(exceedsMaxDailyWith(times('17:00', '18:30'), { kind: 'code', creditMode: 'none', codeKey: 'overtime_off' }, [long])).toBe(false)
    const noBreak = [shift(1, D, 420, 1050)] // 7:00–17:30
    expect(exceedsMaxDailyWith(times('12:00', '12:45'), { kind: 'break', creditMode: 'none', codeKey: null }, [noBreak])).toBe(false)
    expect(exceedsMaxDailyWith(times('12:00', '12:15'), { kind: 'break', creditMode: 'none', codeKey: null }, [noBreak])).toBe(true)
  })
  it('takes a typed second break off the day', () => {
    // 7:00–17:45 with 12:00–12:30: 10:15 h; a second break of 15 minutes makes it 10:00 h.
    expect(exceedsMaxDailyWith(times('7:00', '17:45', '12:00', '12:30'), special, [[]])).toBe(true)
    expect(exceedsMaxDailyWith({ ...times('7:00', '17:45', '12:00', '12:30'), break2Start: '15:00', break2End: '15:15' }, special, [[]])).toBe(false)
  })
})
