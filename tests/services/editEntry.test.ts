import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { changeLog } from '../../server/db/schema'
import { applyToCells, updateEntryTimes } from '../../server/services/entries'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import { entryInputSchema, entryTimesSchema, weekTemplateInputSchema } from '../../server/schemas'
import type { EntryInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, codeId, createTestDb, errorCode, templateId } from '../helpers/fixtures'

const date = '2026-10-06'

describe('the request shapes of the „2. Pause“', () => {
  const times = { start: 585, end: 1140, breakStart: 630, breakEnd: 645 }
  it('takes a second break or null on PUT /api/entries/:id and on an entry of POST /api/entries', () => {
    expect(entryTimesSchema.parse({ ...times, secondBreak: { start: 735, end: 780 } }).secondBreak).toEqual({ start: 735, end: 780 })
    expect(entryTimesSchema.parse({ ...times, secondBreak: null }).secondBreak).toBeNull()
    expect(entryTimesSchema.parse(times)).not.toHaveProperty('secondBreak')
    expect(entryInputSchema.parse({ kind: 'special', ...times, secondBreak: { start: 735, end: 780 } }).secondBreak).toEqual({ start: 735, end: 780 })
    expect(() => entryTimesSchema.parse({ ...times, secondBreak: { start: 735 } })).toThrow()
    expect(() => entryTimesSchema.parse({ ...times, secondBreak: { start: 735, end: 1500 } })).toThrow()
  })
  it('leaves it out of a week/day template entry (the editor sends breaks as entries)', () => {
    const parsed = weekTemplateInputSchema.parse({
      name: 'Woche', groupId: null, entries: [{ kind: 'special', ...times, secondBreak: { start: 735, end: 780 }, employeeId: 1, weekday: 0 }],
    })
    expect(parsed.entries[0]).not.toHaveProperty('secondBreak')
  })
})

describe('editing the times of a clicked entry', () => {
  let db: Db
  let admin: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
  })
  const add = (input: EntryInput) => applyToCells(db, admin, 1, [{ employeeId: anna, date }], 'add', input)
  const cellEntries = () => loadEntries(db, { employeeId: anna, from: date, to: date })
  const find = (kind: string) => cellEntries().find(entry => entry.kind === kind)!

  it('turns a fixed shift with changed times into a special shift', () => {
    add({ kind: 'shift', templateId: templateId(db, 'M') })
    updateEntryTimes(db, admin, 1, find('shift').id, { start: 480, end: 960, breakStart: 700, breakEnd: 730 })
    expect(cellEntries()).toMatchObject([{ kind: 'special', templateId: null, start: 480, end: 960, breakStart: 700, breakEnd: 730, countsAsStaff: true }])
  })
  it('keeps a fixed shift when only its break changes', () => {
    add({ kind: 'shift', templateId: templateId(db, 'M') })
    updateEntryTimes(db, admin, 1, find('shift').id, { start: 465, end: 960, breakStart: 750, breakEnd: 780 })
    expect(cellEntries()).toMatchObject([{ kind: 'shift', shortLabel: 'M', breakStart: 750, breakEnd: 780 }])
    updateEntryTimes(db, admin, 1, find('shift').id, { start: 465, end: 960, breakStart: null, breakEnd: null })
    expect(cellEntries()).toMatchObject([{ kind: 'shift', breakStart: null, breakEnd: null }])
    expect(errorCode(() => updateEntryTimes(db, admin, 1, find('shift').id, { start: 465, end: 960, breakStart: 420, breakEnd: 450 })))
      .toBe('span_break_outside')
  })
  it('keeps HK a non-staff entry when it becomes a special shift', () => {
    add({ kind: 'shift', templateId: templateId(db, 'HK') })
    updateEntryTimes(db, admin, 1, find('shift').id, { start: 660, end: 900, breakStart: null, breakEnd: null })
    expect(cellEntries()).toMatchObject([{ kind: 'special', countsAsStaff: false }])
  })
  it('changes VZ times and additional breaks', () => {
    add({ kind: 'shift', templateId: templateId(db, 'M') })
    add({ kind: 'code', codeId: codeId(db, 'prep_time'), start: 840, end: 960 })
    add({ kind: 'break', start: 900, end: 915 })
    updateEntryTimes(db, admin, 1, find('code').id, { start: 870, end: 960, breakStart: null, breakEnd: null })
    updateEntryTimes(db, admin, 1, find('break').id, { start: 905, end: 920, breakStart: 905, breakEnd: 910 })
    expect(find('code')).toMatchObject({ start: 870, end: 960 })
    expect(find('break')).toMatchObject({ start: 905, end: 920, breakStart: null, breakEnd: null })
  })
  it('rejects changes that break the rules of the day', () => {
    add({ kind: 'shift', templateId: templateId(db, 'F1') })
    add({ kind: 'special', start: 840, end: 960 })
    add({ kind: 'break', start: 900, end: 915 })
    const special = find('special').id
    expect(errorCode(() => updateEntryTimes(db, admin, 1, special, { start: 780, end: 960, breakStart: null, breakEnd: null }))).toBe('entries_overlap')
    expect(errorCode(() => updateEntryTimes(db, admin, 1, special, { start: 840, end: 900, breakStart: null, breakEnd: null }))).toBe('break_outside_work')
    expect(errorCode(() => updateEntryTimes(db, admin, 1, special, { start: 840, end: 960, breakStart: 895, breakEnd: 905 }))).toBe('break_overlap')
    expect(errorCode(() => updateEntryTimes(db, admin, 1, special, { start: 960, end: 840, breakStart: null, breakEnd: null }))).toBe('span_end_before_start')
    expect(errorCode(() => updateEntryTimes(db, admin, 1, 999, { start: 840, end: 960, breakStart: null, breakEnd: null }))).toBe('entry_not_found')
    expect(find('special')).toMatchObject({ start: 840, end: 960 })
  })
  it('rejects full-day codes', () => {
    add({ kind: 'code', codeId: codeId(db, 'sick') })
    expect(errorCode(() => updateEntryTimes(db, admin, 1, find('code').id, { start: 465, end: 960, breakStart: null, breakEnd: null }))).toBe('not_a_timed_entry')
  })
})

describe('the „2. Pause“ of the entry dialog', () => {
  let db: Db
  let admin: SessionUser
  let anna: number
  beforeEach(() => {
    db = createTestDb()
    admin = addUser(db, 'leitung', 'admin')
    anna = addEmployee(db, 'Anna')
  })
  const add = (input: EntryInput) => applyToCells(db, admin, 1, [{ employeeId: anna, date }], 'add', input)
  const cellEntries = () => loadEntries(db, { employeeId: anna, from: date, to: date })
  const find = (kind: string) => cellEntries().find(entry => entry.kind === kind)!
  const breaks = () => cellEntries().filter(entry => entry.kind === 'break').map(entry => [entry.start, entry.end])
  // 9:45–19:00 with 10:30–10:45 (the dialog the user showed).
  const duty = { start: 585, end: 1140, breakStart: 630, breakEnd: 645 }
  const addDuty = () => add({ kind: 'special', ...duty })
  const log = () => db.select().from(changeLog).all()

  it('adds the second break as the cell\'s separate break, with one change-log entry', () => {
    addDuty()
    releaseMonth(db, admin, 1, 2026, 10)
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, secondBreak: { start: 735, end: 780 } })
    expect(cellEntries()).toMatchObject([
      { kind: 'special', start: 585, end: 1140, breakStart: 630, breakEnd: 645 },
      { kind: 'break', start: 735, end: 780, breakStart: null, breakEnd: null, countsAsStaff: false, groupId: null },
    ])
    expect(log()).toEqual([expect.objectContaining({ field: 'entry', before: '9:45–19:00 [10:30–10:45]', after: '9:45–19:00 [10:30–10:45] + [12:15–13:00]' })])
  })
  it('changes the first separate break inside the duty and keeps the others', () => {
    addDuty()
    add({ kind: 'break', start: 900, end: 915 })
    add({ kind: 'break', start: 735, end: 780 })
    const later = cellEntries().find(entry => entry.kind === 'break' && entry.start === 900)!.id
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, secondBreak: { start: 720, end: 765 } })
    expect(breaks()).toEqual([[720, 765], [900, 915]])
    expect(cellEntries().some(entry => entry.id === later)).toBe(true)
  })
  it('deletes it with null and leaves the breaks alone without secondBreak', () => {
    addDuty()
    add({ kind: 'break', start: 735, end: 780 })
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, end: 1110 })
    expect(breaks()).toEqual([[735, 780]])
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, end: 1110, secondBreak: null })
    expect(breaks()).toEqual([])
    expect(find('special')).toMatchObject({ end: 1110 })
    // null without a separate break changes nothing more.
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, secondBreak: null })
    expect(cellEntries()).toHaveLength(1)
  })
  it('finds the break inside the old times when the duty moves with it', () => {
    addDuty()
    add({ kind: 'break', start: 1110, end: 1125 })
    updateEntryTimes(db, admin, 1, find('special').id, { ...duty, end: 1080, secondBreak: { start: 1020, end: 1035 } })
    expect(breaks()).toEqual([[1020, 1035]])
  })
  it('checks the second break and writes nothing on a refusal', () => {
    addDuty()
    add({ kind: 'break', start: 900, end: 915 })
    const id = find('special').id
    const refusal = (secondBreak: { start: number; end: number }, change: Partial<typeof duty> = {}) =>
      errorCode(() => updateEntryTimes(db, admin, 1, id, { ...duty, ...change, secondBreak }))
    expect(refusal({ start: 1130, end: 1150 })).toBe('span_second_break_outside')
    expect(refusal({ start: 640, end: 700 })).toBe('span_breaks_overlap')
    expect(refusal({ start: 737, end: 780 })).toBe('span_not_on_grid')
    // The second break of the dialog is the 15:00 break here; moving it onto… itself is fine, the duty shrinking past it is not.
    expect(refusal({ start: 900, end: 930 }, { end: 960 })).toBeNull()
    expect(cellEntries()).toMatchObject([{ kind: 'special', end: 960 }, { kind: 'break', start: 900, end: 930 }])
    expect(refusal({ start: 900, end: 930 }, { end: 920 })).toBe('span_second_break_outside')
    expect(cellEntries()).toMatchObject([{ kind: 'special', end: 960 }, { kind: 'break', start: 900, end: 930 }])
  })
  it('refuses a second break overlapping another separate break of the day, atomically', () => {
    addDuty()
    add({ kind: 'break', start: 735, end: 780 })
    add({ kind: 'break', start: 900, end: 915 })
    const id = find('special').id
    expect(errorCode(() => updateEntryTimes(db, admin, 1, id, { ...duty, end: 1110, secondBreak: { start: 890, end: 905 } }))).toBe('break_overlap')
    expect(find('special')).toMatchObject({ end: 1140 })
    expect(breaks()).toEqual([[735, 780], [900, 915]])
  })
  it('gives a break entry no second break', () => {
    addDuty()
    add({ kind: 'break', start: 735, end: 780 })
    expect(errorCode(() => updateEntryTimes(db, admin, 1, find('break').id, { start: 735, end: 780, breakStart: null, breakEnd: null, secondBreak: { start: 740, end: 760 } })))
      .toBe('second_break_not_allowed')
  })
  it('enters a new duty with its second break into every cell', () => {
    const bert = addEmployee(db, 'Bert')
    applyToCells(db, admin, 1, [{ employeeId: anna, date }, { employeeId: bert, date }], 'add', { kind: 'special', ...duty, secondBreak: { start: 735, end: 780 } })
    expect(breaks()).toEqual([[735, 780]])
    expect(loadEntries(db, { employeeId: bert, from: date, to: date })).toMatchObject([{ kind: 'special' }, { kind: 'break', start: 735, end: 780 }])
  })
  it('refuses a new entry\'s second break that does not fit, writing nothing', () => {
    expect(errorCode(() => add({ kind: 'special', ...duty, secondBreak: { start: 1130, end: 1150 } }))).toBe('span_second_break_outside')
    expect(errorCode(() => add({ kind: 'special', ...duty, secondBreak: { start: 640, end: 700 } }))).toBe('span_breaks_overlap')
    expect(errorCode(() => add({ kind: 'break', start: 735, end: 780, secondBreak: { start: 740, end: 760 } }))).toBe('second_break_not_allowed')
    expect(errorCode(() => add({ kind: 'code', codeId: codeId(db, 'office'), secondBreak: { start: 740, end: 760 } }))).toBe('second_break_not_allowed')
    expect(cellEntries()).toEqual([])
    // A further separate break the cell keeps (not the replaced duty's „2. Pause“) may not overlap it either.
    add({ kind: 'special', start: 480, end: 1140 })
    add({ kind: 'break', start: 700, end: 715 })
    add({ kind: 'break', start: 760, end: 775 })
    expect(errorCode(() => add({ kind: 'special', ...duty, secondBreak: { start: 770, end: 790 } }))).toBe('break_overlap')
    expect(cellEntries()).toMatchObject([{ kind: 'special', start: 480 }, { kind: 'break', start: 700 }, { kind: 'break', start: 760 }])
  })
  it('applies a „2. Pause“ typed with the duty the cell already holds: added, changed, or nothing when identical', () => {
    addDuty()
    releaseMonth(db, admin, 1, 2026, 10)
    add({ kind: 'special', ...duty, secondBreak: { start: 735, end: 780 } })
    expect(cellEntries()).toMatchObject([{ kind: 'special', start: 585, end: 1140 }, { kind: 'break', start: 735, end: 780 }])
    expect(log()).toEqual([expect.objectContaining({ before: '9:45–19:00 [10:30–10:45]', after: '9:45–19:00 [10:30–10:45] + [12:15–13:00]' })])
    add({ kind: 'special', ...duty, secondBreak: { start: 750, end: 795 } })
    expect(breaks()).toEqual([[750, 795]])
    expect(log()).toHaveLength(2)
    // The same duty and the same „2. Pause“ again: nothing changes, nothing is logged.
    add({ kind: 'special', ...duty, secondBreak: { start: 750, end: 795 } })
    add({ kind: 'special', ...duty })
    expect(breaks()).toEqual([[750, 795]])
    expect(log()).toHaveLength(2)
    // The same duty with a „2. Pause“ overlapping another break of the cell is refused, writing nothing.
    add({ kind: 'break', start: 900, end: 915 })
    expect(errorCode(() => add({ kind: 'special', ...duty, secondBreak: { start: 890, end: 905 } }))).toBe('break_overlap')
    expect(breaks()).toEqual([[750, 795], [900, 915]])
  })
  it('lets the typed „2. Pause“ of a changed duty take the place of the replaced duty\'s one', () => {
    addDuty()
    add({ kind: 'break', start: 735, end: 780 })
    add({ kind: 'break', start: 1000, end: 1015 })
    // 9:45–19:15 with 12:30–13:00: the old 12:15–13:00 is replaced (no overlap refusal), 16:40 stays.
    add({ kind: 'special', ...duty, end: 1155, secondBreak: { start: 750, end: 780 } })
    expect(cellEntries()).toMatchObject([{ kind: 'special', start: 585, end: 1155 }, { kind: 'break' }, { kind: 'break' }])
    expect(breaks()).toEqual([[750, 780], [1000, 1015]])
    // A new „2. Pause“ elsewhere also replaces it instead of adding a third break.
    add({ kind: 'special', ...duty, secondBreak: { start: 900, end: 930 } })
    expect(breaks()).toEqual([[900, 930], [1000, 1015]])
  })
})
