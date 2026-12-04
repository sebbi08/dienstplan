import { describe, expect, it } from 'vitest'
import type { MyPlanDayDto } from '../../shared/types/api'
import { leaveHintText, myPlanLines, splitMyPlanDays } from '../../app/utils/myPlanDays'
import { isCompactMyPlanDay } from '../../app/utils/dayCards'
import { weekday } from '../../shared/domain/dates'

const day = (date: string, patch: Partial<MyPlanDayDto> = {}): MyPlanDayDto => {
  const index = weekday(date)
  return {
    date, weekday: index, isWeekend: index >= 5, holidayKey: null, closureLabel: null, info1: '', info2: '', autoEvents: [], events: [],
    entries: [], changes: [], ...patch,
  }
}
const duty = { id: 1 } as MyPlanDayDto['entries'][number]
/** 30.11.–06.12.2026: Monday to Sunday. */
const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
const compact = (entry: MyPlanDayDto) => isCompactMyPlanDay(entry, 0)

describe('splitMyPlanDays („Heute“ on top of „Mein Dienstplan“)', () => {
  it('puts today first, the days after it below and the days before it aside', () => {
    const days = week.map(date => day(date))
    const split = splitMyPlanDays(days, '2026-12-03')
    expect(split.today?.date).toBe('2026-12-03')
    expect(split.past.map(entry => entry.date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02'])
    expect(split.upcoming.map(entry => entry.date)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06'])
  })

  it('keeps every day in order for another month (no „Heute“, nothing aside)', () => {
    const days = week.map(date => day(date))
    expect(splitMyPlanDays(days, '2027-01-04')).toEqual({ past: [], today: null, upcoming: days })
    expect(splitMyPlanDays(days, '2026-11-01')).toEqual({ past: [], today: null, upcoming: days })
  })

  it('has no days aside on the first day and none below on the last', () => {
    const days = week.map(date => day(date))
    expect(splitMyPlanDays(days, '2026-11-30').past).toEqual([])
    expect(splitMyPlanDays(days, '2026-12-06').upcoming).toEqual([])
  })
})

describe('myPlanLines (one slim line „Sa/So frei“ per free weekend)', () => {
  it('merges a free Saturday and Sunday into one line', () => {
    const lines = myPlanLines(week.map(date => day(date, date < '2026-12-05' ? { entries: [duty] } : {})), compact)
    expect(lines.map(line => line.kind)).toEqual(['day', 'day', 'day', 'day', 'day', 'weekend'])
    const weekend = lines.at(-1)!
    expect(weekend.kind === 'weekend' && weekend.days.map(entry => entry.date)).toEqual(['2026-12-05', '2026-12-06'])
  })

  it('keeps a weekend day with a duty, a holiday, a closure, Elternzeit or a leave hint on its own', () => {
    for (const patch of [
      { entries: [duty] }, { holidayKey: 'boxing_day' as const }, { closureLabel: 'Sommerschließzeit' },
      { parentalLeave: true }, { longAbsence: true }, { leaveHint: { status: 'open' as const, kind: 'vacation' as const } },
    ]) {
      const lines = myPlanLines([day('2026-12-05', patch), day('2026-12-06')], compact)
      expect(lines.map(line => line.kind), JSON.stringify(patch)).toEqual(['day', 'day'])
    }
  })

  it('leaves a lone Sunday (the month starts with it) as one day', () => {
    expect(myPlanLines([day('2026-11-01'), day('2026-11-02')], compact).map(line => line.kind)).toEqual(['day', 'day'])
  })

  it('never merges a free weekday', () => {
    expect(myPlanLines([day('2026-12-04'), day('2026-12-05'), day('2026-12-06')], compact).map(line => line.kind)).toEqual(['day', 'weekend'])
  })
})

describe('leaveHintText (own leave in „Mein Dienstplan“)', () => {
  it('names open and approved requests of both kinds', () => {
    expect(leaveHintText({ status: 'open', kind: 'vacation' })).toBe('Urlaub beantragt')
    expect(leaveHintText({ status: 'open', kind: 'overtime_off' })).toBe('ÜF beantragt')
    expect(leaveHintText({ status: 'approved', kind: 'vacation' })).toBe('Urlaub genehmigt – wird noch eingetragen')
    expect(leaveHintText({ status: 'approved', kind: 'overtime_off' })).toBe('ÜF genehmigt – wird noch eingetragen')
  })

  it('keeps a free weekday with a leave hint as a card, not as a slim line', () => {
    expect(isCompactMyPlanDay(day('2026-12-04', { leaveHint: { status: 'approved', kind: 'vacation' } }), 0)).toBe(false)
  })
})
