import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../../server/db/client'
import { entries, planUndoSteps } from '../../server/db/schema'
import { deleteCategories } from '../../server/services/employeeDeletion'
import { applyToCells } from '../../server/services/entries'
import { recordPlanEdit, replayPlanSteps, type UndoOwner } from '../../server/services/planUndo'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, errorCode, templateId } from '../helpers/fixtures'

// Small limits, so a few cells reach them (the real ones: about 2 MB a step, 20 MB an account).
vi.mock('../../shared/domain/planUndo', async original => ({
  ...await original<typeof import('../../shared/domain/planUndo')>(), MAX_UNDO_STEP_SIZE: 20_000, MAX_UNDO_USER_SIZE: 30_000,
}))

/** „Rückgängig“: how big a step and all steps of an account may get, and which steps go with a person's data. */
const NOW = new Date('2026-12-14T09:00:00.000Z')
const DAYS = ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22']

let db: Db
let people: number[]
let leitung: SessionUser
let owner: UndoOwner

/** A shift with a note of `length` characters into `count` cells from `offset` (people × the week's days). */
function plan(count: number, offset = 0, length = 100, as = owner) {
  const cells = people.flatMap(employeeId => DAYS.map(date => ({ employeeId, date }))).slice(offset, offset + count)
  const entry = { kind: 'shift' as const, templateId: templateId(db, 'F1'), note: 'x'.repeat(length) }
  return recordPlanEdit(db, as, { cells }, 'cells', tx => applyToCells(tx, leitung, 1, cells, 'replace', entry as never, { now: NOW }), NOW).undo
}

beforeEach(() => {
  db = createTestDb()
  people = Array.from({ length: 10 }, (_, index) => addEmployee(db, `Person ${index}`))
  leitung = addUser(db, 'leitung', 'admin')
  owner = { userId: leitung.id, facilityId: 1, origin: 'web' }
})

describe('limits', () => {
  it('does not remember a step bigger than the limit, and says so (the edit itself is made)', () => {
    expect(plan(4)).toMatchObject({ undoStep: { id: expect.any(Number) } })
    expect(plan(40, 4)).toEqual({ undoStep: null, undoTooLarge: true })
    expect(db.select().from(entries).all().filter(row => row.kind === 'shift')).toHaveLength(44)
    expect(db.select().from(planUndoSteps).all()).toHaveLength(1)
  })

  it('keeps the newest steps of an account within its total, across places; the oldest go', () => {
    const ids = [0, 1, 2, 3].map(index => plan(10, index * 10, 300).undoStep!.id)
    const atTablet = plan(5, 40, 100, { ...owner, origin: 'tablet:abc' }).undoStep!.id
    const kept = db.select({ id: planUndoSteps.id }).from(planUndoSteps).all().map(row => row.id)
    expect(kept).toContain(atTablet)
    expect(kept).toContain(ids.at(-1))
    expect(kept).not.toContain(ids[0])
    expect(errorCode(() => replayPlanSteps(db, { ...leitung, facilityId: 1 }, 'web', [ids[0]!], 'undo', NOW))).toBe('undo_step_not_found')
  })

  it('deleting a category of a person\'s data deletes the steps holding their plan rows', () => {
    plan(5)
    plan(5, 5)
    expect(db.select().from(planUndoSteps).all()).toHaveLength(2)
    deleteCategories(db, people[0]!, ['immediate'])
    expect(db.select().from(planUndoSteps).all().map(row => JSON.parse(row.scope).cells[0].employeeId)).toEqual([people[1]])
  })
})
