import { describe, expect, it } from 'vitest'
import { dutiesReplacedBy, sameDuty } from '../../shared/domain/replaceDuty'
import type { CodeKey, DomainEntry, EntryKind } from '../../shared/domain/types'

const entry = (kind: EntryKind, start: number | null, end: number | null, extra: Partial<DomainEntry> = {}): DomainEntry => ({
  employeeId: 1, date: '2026-10-06', kind, codeKey: null, creditMode: 'timed', start, end, breakStart: null, breakEnd: null,
  countsAsStaff: kind !== 'break', ...extra,
})
const code = (key: CodeKey, start: number | null, end: number | null) =>
  entry('code', start, end, { codeKey: key, creditMode: start === null ? 'daily_target' : 'timed' })

/** A new shift or Sonderdienst replaces the shifts and Sonderdienste of the cell that overlap it (decision 2026-12-04). */
describe('the entries a new duty replaces', () => {
  const early = entry('shift', 420, 795)
  const middle = entry('shift', 465, 960, { breakStart: 700, breakEnd: 730 })

  it('replaces an overlapping shift or Sonderdienst, in both directions', () => {
    expect(dutiesReplacedBy([early], middle)).toEqual([early])
    const special = entry('special', 480, 720)
    expect(dutiesReplacedBy([early], special)).toEqual([early])
    expect(dutiesReplacedBy([special], middle)).toEqual([special])
  })

  it('replaces nothing without overlap: a split shift stays possible (adjacent is no overlap)', () => {
    expect(dutiesReplacedBy([entry('shift', 420, 660)], entry('special', 900, 1020))).toEqual([])
    expect(dutiesReplacedBy([early], entry('special', 795, 900))).toEqual([])
  })

  it('replaces every overlapping duty of a split shift, keeping one that does not overlap', () => {
    const morning = entry('shift', 420, 600)
    const noon = entry('special', 660, 780)
    const evening = entry('special', 900, 1020)
    expect(dutiesReplacedBy([morning, noon, evening], entry('special', 540, 720))).toEqual([morning, noon])
  })

  it('keeps timed codes (Büro, VZ, Arzt) and full-day absences: they are no shifts', () => {
    const day = [code('office', 480, 540), code('prep_time', 600, 660), code('doctor', 960, 1020), code('vacation', null, null)]
    expect(dutiesReplacedBy(day, middle)).toEqual([])
  })

  it('only a shift or Sonderdienst replaces: a break or a timed code replaces nothing', () => {
    expect(dutiesReplacedBy([early], entry('break', 600, 615))).toEqual([])
    expect(dutiesReplacedBy([early], code('office', 480, 540))).toEqual([])
    expect(dutiesReplacedBy([early], entry('special', null, null))).toEqual([])
  })

  it('takes a separate break of a replaced shift along unless it still lies inside a duty (the new one or a kept one)', () => {
    const lateBreak = entry('break', 600, 615)
    // 10:00–10:15 lies inside the new 8:45–17:00 too: it stays.
    expect(dutiesReplacedBy([early, lateBreak], entry('shift', 525, 1020, { breakStart: 730, breakEnd: 760 }))).toEqual([early])
    // 11:40–18:00 does not hold it any more: it goes with F1.
    expect(dutiesReplacedBy([early, lateBreak], entry('special', 700, 1080))).toEqual([early, lateBreak])
    // A kept VZ around it holds it.
    const vz = code('prep_time', 590, 630)
    expect(dutiesReplacedBy([early, vz, lateBreak], entry('special', 700, 1080))).toEqual([early])
  })

  it('takes a separate break along that would overlap the new duty\'s own break', () => {
    const lunch = entry('break', 700, 720)
    expect(dutiesReplacedBy([early, lunch], middle)).toEqual([early, lunch])
  })

  it('knows the same duty chosen again: same kind, times and break', () => {
    expect(sameDuty(middle, entry('shift', 465, 960, { breakStart: 700, breakEnd: 730, note: 'x' } as Partial<DomainEntry>))).toBe(true)
    expect(sameDuty(middle, entry('special', 465, 960, { breakStart: 700, breakEnd: 730 }))).toBe(false)
    expect(sameDuty(middle, entry('shift', 465, 960))).toBe(false)
    expect(sameDuty(early, entry('shift', 420, 780))).toBe(false)
  })

  it('leaves breaks of other duties alone', () => {
    const evening = entry('special', 900, 1020)
    const eveningBreak = entry('break', 950, 960)
    expect(dutiesReplacedBy([entry('shift', 420, 600), evening, eveningBreak], entry('special', 480, 720)))
      .toEqual([expect.objectContaining({ start: 420, end: 600 })])
  })
})
