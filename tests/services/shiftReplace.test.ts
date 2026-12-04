import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { changeLog, earlySickLeaves } from '../../server/db/schema'
import { ServiceError } from '../../server/lib/errors'
import { applyToCells } from '../../server/services/entries'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import type { EntryInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addHelpOut, addUser, codeId, createTestDb, errorCode, templateId } from '../helpers/fixtures'

const date = '2026-10-06'

/**
 * „Dienst ändern: einfach den neuen Dienst wählen“ (decision 2026-12-04): a shift or Sonderdienst added to a cell
 * replaces the shifts and Sonderdienste there that overlap it; everything else keeps the always-add rules.
 */
describe('a new duty replaces an overlapping one', () => {
  let db: Db
  let admin: SessionUser
  let anna: number
  let ben: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
    ben = addEmployee(db, 'Ben')
  })
  const add = (input: EntryInput, cells = [{ employeeId: anna, date }]) => applyToCells(db, admin, 1, cells, 'add', input)
  const shift = (label: string): EntryInput => ({ kind: 'shift', templateId: templateId(db, label) })
  const timed = (key: string, start: number, end: number): EntryInput => ({ kind: 'code', codeId: codeId(db, key), start, end })
  const dayOf = (employeeId: number, on = date) => loadEntries(db, { employeeId, from: on, to: on })
    .map(entry => [entry.kind === 'shift' ? entry.shortLabel : entry.codeKey ?? entry.kind, entry.start, entry.end])

  it('replaces an overlapping shift with the new one, its break included (7:00–13:15 becomes 7:45–16:00)', () => {
    add(shift('F1'))
    add(shift('M'))
    expect(loadEntries(db, { employeeId: anna, from: date, to: date }))
      .toEqual([expect.objectContaining({ shortLabel: 'M', start: 465, end: 960, breakStart: 700, breakEnd: 730 })])
    add(shift('S'))
    expect(loadEntries(db, { employeeId: anna, from: date, to: date }))
      .toEqual([expect.objectContaining({ shortLabel: 'S', start: 525, end: 1020, breakStart: 730, breakEnd: 760 })])
  })

  it('adds a duty that does not overlap: a split shift stays possible', () => {
    add({ kind: 'special', start: 420, end: 660 })
    add({ kind: 'special', start: 900, end: 1020 })
    expect(dayOf(anna)).toEqual([['special', 420, 660], ['special', 900, 1020]])
    // A third one over both halves replaces them.
    add({ kind: 'special', start: 600, end: 960 })
    expect(dayOf(anna)).toEqual([['special', 600, 960]])
  })

  it('lets a Sonderdienst replace a shift and a shift replace a Sonderdienst', () => {
    add(shift('F1'))
    add({ kind: 'special', start: 480, end: 720 })
    expect(dayOf(anna)).toEqual([['special', 480, 720]])
    add(shift('S'))
    expect(dayOf(anna)).toEqual([['S', 525, 1020]])
  })

  it('takes a separate break of the replaced shift along unless it still lies inside the new duty', () => {
    add(shift('F1'))
    add({ kind: 'break', start: 600, end: 615 })
    add(shift('S'))
    expect(dayOf(anna)).toEqual([['S', 525, 1020], ['break', 600, 615]])
    add({ kind: 'special', start: 700, end: 1080 })
    expect(dayOf(anna)).toEqual([['special', 700, 1080]])
  })

  it('takes a separate break along that would overlap the new shift\'s own break', () => {
    add(shift('F1'))
    add({ kind: 'break', start: 700, end: 720 })
    add(shift('M'))
    expect(dayOf(anna)).toEqual([['M', 465, 960]])
  })

  it('keeps VZ, Büro and Arzt beside the new duty', () => {
    add(shift('M'))
    add(timed('prep_time', 480, 540))
    add(timed('office', 900, 960))
    add(timed('doctor', 960, 1000))
    add(shift('F2'))
    expect(dayOf(anna)).toEqual([['F2', 450, 945], ['prep_time', 480, 540], ['office', 900, 960], ['doctor', 960, 1000]])
  })

  it('still refuses a new duty that overlaps a kept Arzt, and leaves the cell as it was', () => {
    add(shift('M'))
    add(timed('doctor', 960, 1020))
    expect(errorCode(() => add(shift('S')))).toBe('entries_overlap')
    expect(dayOf(anna)).toEqual([['M', 465, 960], ['doctor', 960, 1020]])
  })

  it('keeps today\'s rules for a break or a timed code: an overlap with a shift is refused, nothing replaced', () => {
    add(shift('M'))
    add(timed('office', 480, 600))
    expect(errorCode(() => add(timed('office', 540, 660)))).toBe('entries_overlap')
    expect(errorCode(() => add(timed('doctor', 540, 660)))).toBe('entries_overlap')
    expect(errorCode(() => add({ kind: 'break', start: 700, end: 715 }))).toBe('break_overlap')
    expect(dayOf(anna)).toEqual([['M', 465, 960], ['office', 480, 600]])
  })

  it('decides per cell when several are selected: replaced in one, added in another, a refusal rolls all back', () => {
    const tuesday = '2026-10-07'
    add(shift('F1'))
    add({ kind: 'special', start: 960, end: 1080 }, [{ employeeId: ben, date }])
    add(shift('M'), [{ employeeId: anna, date }, { employeeId: ben, date }])
    expect(dayOf(anna)).toEqual([['M', 465, 960]])
    expect(dayOf(ben)).toEqual([['M', 465, 960], ['special', 960, 1080]])

    add(timed('doctor', 960, 1020), [{ employeeId: anna, date: tuesday }])
    add(shift('F1'), [{ employeeId: ben, date: tuesday }])
    let caught: unknown = null
    try {
      add(shift('S'), [{ employeeId: ben, date: tuesday }, { employeeId: anna, date: tuesday }])
    }
    catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ServiceError)
    expect((caught as ServiceError).details).toEqual({ employeeId: anna, date: tuesday, name: 'Anna' })
    expect(dayOf(ben, tuesday)).toEqual([['F1', 420, 795]])
  })

  it('logs one change per cell in a released month, before and after', () => {
    add(shift('F1'))
    releaseMonth(db, admin, 1, 2026, 10)
    add(shift('M'))
    const rows = db.select().from(changeLog).all()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ date, employeeId: anna, field: 'entry', before: expect.stringContaining('7:00–13:15') })
    expect(rows[0]!.after).toContain('7:45–16:00')
    expect(rows[0]!.after).not.toContain('7:00–13:15')
  })

  it('keeps the „Im Dienst erkrankt“ marker: the day still has a duty', () => {
    add(shift('F1'))
    db.insert(earlySickLeaves).values({ employeeId: anna, date, leftAt: 600, createdAt: '2026-10-06T10:00:00.000Z', createdBy: admin.id }).run()
    add(shift('M'))
    expect(db.select().from(earlySickLeaves).all()).toHaveLength(1)
  })

  it('leaves the cell untouched when the same duty is chosen again: no change, nothing logged', () => {
    const mice = addGroup(db, 1, 'Mäuse')
    add({ ...shift('F1'), note: 'Elterngespräch 10 Uhr', homeOffice: true, groupId: mice })
    const [before] = loadEntries(db, { employeeId: anna, from: date, to: date })
    releaseMonth(db, admin, 1, 2026, 10)
    add(shift('F1'), [{ employeeId: anna, date }, { employeeId: ben, date }])
    expect(loadEntries(db, { employeeId: anna, from: date, to: date })).toEqual([before])
    // Ben's empty cell got the shift (logged); Anna's stayed as it was (nothing logged for her).
    expect(db.select().from(changeLog).all().map(row => row.employeeId)).toEqual([ben])
  })

  it('carries the note, home office and „→ Gruppe“ of the replaced duty over unless the input sets its own', () => {
    const mice = addGroup(db, 1, 'Mäuse')
    const bears = addGroup(db, 1, 'Bären')
    add({ ...shift('F1'), note: 'Elterngespräch 10 Uhr', homeOffice: true, groupId: mice })
    add(shift('M'))
    expect(loadEntries(db, { employeeId: anna, from: date, to: date })).toEqual([expect.objectContaining({
      shortLabel: 'M', note: 'Elterngespräch 10 Uhr', homeOffice: true, groupId: mice, countsAsStaff: true,
    })])
    add({ kind: 'special', start: 480, end: 900, note: 'Neu', homeOffice: false, groupId: bears })
    expect(loadEntries(db, { employeeId: anna, from: date, to: date })).toEqual([expect.objectContaining({
      kind: 'special', note: 'Neu', homeOffice: false, groupId: bears,
    })])
    // Whether it counts as staff follows the new service (HK does not).
    add(shift('HK'))
    expect(loadEntries(db, { employeeId: anna, from: date, to: date })).toEqual([expect.objectContaining({
      shortLabel: 'HK', note: 'Neu', countsAsStaff: false, groupId: bears,
    })])
  })

  it('refuses a new duty whose own break overlaps a separate break that stays', () => {
    add(shift('F1'))
    add(timed('prep_time', 720, 840))
    add({ kind: 'break', start: 800, end: 820 })
    expect(errorCode(() => add({ kind: 'special', start: 540, end: 1020, breakStart: 795, breakEnd: 825 }))).toBe('break_overlap')
    expect(dayOf(anna)).toEqual([['F1', 420, 795], ['prep_time', 720, 840], ['break', 800, 820]])
    add({ kind: 'special', start: 540, end: 1020, breakStart: 840, breakEnd: 870 })
    expect(dayOf(anna)).toEqual([['special', 540, 1020], ['prep_time', 720, 840], ['break', 800, 820]])
  })

  it('works the same in a helper\'s cell of the plan', () => {
    const krippe = addFacility(db, 'Krippe')
    const kim = addEmployee(db, 'Kim', { facilityId: krippe })
    addHelpOut(db, kim, 1, 2026, 10)
    add({ kind: 'special', start: 420, end: 780 }, [{ employeeId: kim, date }])
    add({ kind: 'special', start: 600, end: 960 }, [{ employeeId: kim, date }])
    expect(loadEntries(db, { employeeId: kim, from: date, to: date }))
      .toEqual([expect.objectContaining({ kind: 'special', start: 600, end: 960, helpFacilityId: 1 })])
  })
})
