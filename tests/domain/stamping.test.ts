import { describe, expect, it } from 'vitest'
import { creditedMinutes, mayStampVia, plannedBreakMinutes, todayRecorded, todayWorked } from '../../shared/domain/stamping'

const day = (...spans: [number, number][]) => spans.map(([start, end]) => ({ start, end }))

describe('stamping options', () => {
  it('always allows the tablet, and the own phone only with "both"', () => {
    expect([mayStampVia('both', 'self'), mayStampVia('both', 'terminal')]).toEqual([true, true])
    expect([mayStampVia('tablet', 'self'), mayStampVia('tablet', 'terminal')]).toEqual([false, true])
  })
  it('sums the planned breaks of a day', () => {
    expect(plannedBreakMinutes([
      { kind: 'shift', start: 465, end: 960, breakStart: 700, breakEnd: 730 },
      { kind: 'break', start: 900, end: 915, breakStart: null, breakEnd: null },
      { kind: 'code', start: 450, end: 570, breakStart: null, breakEnd: null },
    ])).toBe(45)
  })
  it('counts clocked time as it is when breaks are clocked', () => {
    expect(creditedMinutes(day([465, 700], [730, 960]), 'stamp', 30)).toBe(465)
    expect(creditedMinutes(day([465, 960]), 'stamp', 30)).toBe(495)
  })
  it('deducts the planned break in full when breaks are automatic, without deducting twice', () => {
    expect(creditedMinutes(day([465, 960]), 'auto', 30)).toBe(465) // 8:15 present, 30 min deducted
    expect(creditedMinutes(day([465, 700], [730, 960]), 'auto', 30)).toBe(465) // clocked anyway: nothing more
    expect(creditedMinutes(day([465, 700], [715, 960]), 'auto', 30)).toBe(465) // 15 clocked + 15 deducted
    expect(creditedMinutes(day([465, 960]), 'auto', 0)).toBe(465) // no planned break: legal 30 min
    expect(creditedMinutes(day([420, 720]), 'auto', 0)).toBe(300) // 5 h: no break needed
    expect(creditedMinutes([], 'auto', 30)).toBe(0)
  })
})

describe('todayWorked („Heute gearbeitet“)', () => {
  const now = 14 * 60 + 30 // 14:30
  const shift = { kind: 'shift' as const, creditMode: null, start: 420, end: 930, breakStart: 720, breakEnd: 750 }
  const homeOffice = { kind: 'shift' as const, creditMode: null, start: 840, end: 960, breakStart: null, breakEnd: null, homeOffice: true }

  it('is null without records and without home office', () => {
    expect(todayWorked([], [], 'stamp', now)).toBeNull()
    expect(todayWorked([], [shift], 'auto', now)).toBeNull()
  })
  it('counts closed records as a finished day would', () => {
    expect(todayWorked(day([420, 720], [750, 840]), [shift], 'stamp', now)).toEqual({ minutes: 390, open: false })
  })
  it('counts an open record until now and marks it open', () => {
    expect(todayWorked([{ start: 420, end: 720 }, { start: 750, end: null }], [shift], 'stamp', now)).toEqual({ minutes: 300 + 120, open: true })
    // Clocked in after „now“ (clock difference): counts nothing yet, still open.
    expect(todayWorked([{ start: 900, end: null }], [], 'stamp', now)).toEqual({ minutes: 0, open: true })
  })
  it('deducts the planned break with automatic breaks, also from an open record', () => {
    // 7:00 until 14:30 present = 450, the planned 30 min deducted.
    expect(todayWorked([{ start: 420, end: null }], [shift], 'auto', now)).toEqual({ minutes: 420, open: true })
    expect(todayWorked(day([420, 870]), [shift], 'auto', now)).toEqual({ minutes: 420, open: false })
  })
  it('while clocked in, deducts only the part of the planned break before now', () => {
    const open = [{ start: 420, end: null }]
    // 08:00: one hour, the break at 12:00 is still ahead.
    expect(todayWorked(open, [shift], 'auto', 480)).toEqual({ minutes: 60, open: true })
    // 12:15: 5:15 present, 15 minutes of the break so far.
    expect(todayWorked(open, [shift], 'auto', 735)).toEqual({ minutes: 300, open: true })
    // An additional break entry later in the day is not deducted in advance either.
    const extra = { kind: 'break' as const, creditMode: null, start: 840, end: 855, breakStart: null, breakEnd: null }
    expect(todayWorked(open, [shift, extra], 'auto', 780)).toEqual({ minutes: 360 - 30, open: true })
    // Once clocked out, the whole planned break counts as for a finished day.
    expect(todayWorked(day([420, 780]), [shift, extra], 'auto', 780)).toEqual({ minutes: 360 - 45, open: false })
  })
  it('counts home office as stamped, also without any record, but only up to now (open while some lies ahead)', () => {
    expect(todayWorked([], [homeOffice], 'stamp', now)).toEqual({ minutes: 30, open: true })
    expect(todayWorked(day([420, 720]), [homeOffice], 'stamp', now)).toEqual({ minutes: 300 + 30, open: true })
    expect(todayWorked([], [homeOffice], 'stamp', 16 * 60)).toEqual({ minutes: 120, open: false })
    expect(todayWorked(day([420, 720]), [homeOffice], 'stamp', 17 * 60)).toEqual({ minutes: 300 + 120, open: false })
  })
  it('home office 14:00–18:00 without stamps: 0 h open at 9:00, 1 h open at 15:00, 4 h closed after 18:00', () => {
    const afternoon = { ...homeOffice, start: 14 * 60, end: 18 * 60 }
    for (const mode of ['stamp', 'auto'] as const) {
      expect(todayWorked([], [afternoon], mode, 9 * 60)).toEqual({ minutes: 0, open: true })
      expect(todayWorked([], [afternoon], mode, 15 * 60)).toEqual({ minutes: 60, open: true })
      expect(todayWorked([], [afternoon], mode, 18 * 60)).toEqual({ minutes: 240, open: false })
      expect(todayWorked([], [afternoon], mode, 19 * 60)).toEqual({ minutes: 240, open: false })
    }
  })
  it('mixes stamps and home office: the clocked part as before, the home office up to now', () => {
    const afternoon = { ...homeOffice, start: 14 * 60, end: 18 * 60 }
    // Clocked 7:00–12:00, home office from 14:00; at 15:00 5 h + 1 h, open; after 18:00 5 h + 4 h with the legal 30 min
    // (automatic breaks, the gap 12–14 covers it).
    expect(todayWorked(day([420, 720]), [afternoon], 'stamp', 15 * 60)).toEqual({ minutes: 300 + 60, open: true })
    expect(todayWorked(day([420, 720]), [afternoon], 'auto', 15 * 60)).toEqual({ minutes: 300 + 60, open: true })
    expect(todayWorked(day([420, 720]), [afternoon], 'auto', 19 * 60)).toEqual({ minutes: 540, open: false })
    // Still clocked in at 13:00 with home office ahead: the record until now, no home office yet.
    expect(todayWorked([{ start: 420, end: null }], [afternoon], 'stamp', 13 * 60)).toEqual({ minutes: 360, open: true })
    // A break inside the home office is deducted there only as far as it lies before now.
    const homeBreak = { kind: 'break' as const, creditMode: null, start: 15 * 60, end: 15 * 60 + 30, breakStart: null, breakEnd: null }
    expect(todayWorked(day([420, 720]), [afternoon, homeBreak], 'auto', 15 * 60 + 15)).toEqual({ minutes: 300 + 60, open: true })
    expect(todayWorked(day([420, 720]), [afternoon, homeBreak], 'auto', 16 * 60)).toEqual({ minutes: 300 + 90, open: true })
    expect(todayWorked(day([420, 720]), [afternoon, homeBreak], 'auto', 19 * 60)).toEqual({ minutes: 300 + 210, open: false })
  })
})

describe('todayRecorded („Ist“ of today on the time page)', () => {
  const now = 14 * 60 + 30
  const shift = { kind: 'shift' as const, creditMode: null, start: 420, end: 930, breakStart: 720, breakEnd: 750 }
  const homeOffice = { kind: 'shift' as const, creditMode: null, start: 840, end: 960, breakStart: null, breakEnd: null, homeOffice: true }

  it('is gross like the other days: nothing deducted, also with an open record counted until now', () => {
    expect(todayRecorded([], [shift], now)).toBeNull()
    expect(todayRecorded(day([420, 840]), [shift], now)).toEqual({ minutes: 420, open: false })
    expect(todayRecorded([{ start: 420, end: null }], [shift], now)).toEqual({ minutes: 450, open: true })
    expect(todayRecorded(day([420, 720]), [homeOffice], now)).toEqual({ minutes: 300 + 30, open: true })
    expect(todayRecorded([], [homeOffice], now)).toEqual({ minutes: 30, open: true })
    expect(todayRecorded([], [homeOffice], 9 * 60)).toEqual({ minutes: 0, open: true })
    expect(todayRecorded(day([420, 720]), [homeOffice], 16 * 60)).toEqual({ minutes: 300 + 120, open: false })
  })
})
