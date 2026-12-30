import { asc, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { balanceAdjustments, childGroupChanges, children, employees, terminalUnlocks, timeRecords, users } from '../../server/db/schema'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import { planGroupChange } from '../../server/services/childGroupChanges'
import { runDaily } from '../../server/services/dailyRun'
import { setGroupForSchoolChildren } from '../../server/services/groups'
import { schoolLeavers, setAutoLeave } from '../../server/services/schoolChildren'
import { setPin } from '../../server/services/terminal'
import { unlockChildren } from '../../server/services/tabletUnlock'
import type { ChildActor } from '../../server/lib/childViewer'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'

const TODAY = '2026-10-13'
const NOW = new Date('2026-10-13T08:30:00.000Z')
const KEEP_ALL = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }
/** Born on the default cutoff (30 June, six years): the school start is 1 September 2027. */
const BORN_ON_CUTOFF = '2021-06-30'
const SCHOOL_START = '2027-09-01'
const DAY_BEFORE = '2027-08-31'

describe('the daily run', () => {
  let db: Db
  let admin: ChildActor
  let bears: number
  let mice: number
  let messages: { level: 'info' | 'error'; text: string }[]
  const log = {
    info: (...parts: unknown[]) => { messages.push({ level: 'info', text: parts.map(String).join(' ') }) },
    error: (...parts: unknown[]) => {
      messages.push({ level: 'error', text: parts.map(part => (part instanceof Error ? `${part.message} ${part.stack}` : String(part))).join(' ') })
    },
  }
  beforeEach(() => {
    db = createTestDb()
    admin = asChildViewer(addUser(db, 'leitung', 'admin'))
    bears = addGroup(db, 1, 'Bären')
    mice = addGroup(db, 1, 'Mäuse')
    messages = []
  })

  const row = (id: number) => db.select().from(children).where(eq(children.id, id)).get()
  const history = (id: number) => db.select().from(childGroupChanges).where(eq(childGroupChanges.childId, id))
    .orderBy(asc(childGroupChanges.fromDate), asc(childGroupChanges.id)).all()
    .map(entry => [entry.fromDate, entry.groupId, entry.appliedAt !== null])
  const switchOn = (facilityId = 1) => setAutoLeave(db, facilityId, true, TODAY, schoolLeavers(db, facilityId, TODAY))
  const plan = (id: number, groupId: number, date: string, newContract?: boolean) => planGroupChange(
    db, admin, 1, id, { groupId, date, keep: { ...KEEP_ALL, health: false }, ...(newContract === undefined ? {} : { newContract }) }, TODAY, NOW,
  )
  /** A change due on the school start day, a school child due that day and a record whose retention ended that day (it stays). */
  const threeDue = () => {
    const changing = addChild(db, 1, { firstName: 'Lena', lastName: 'Meier', groupId: bears })
    plan(changing, mice, SCHOOL_START)
    const schoolChild = addChild(db, 1, { firstName: 'Ole', lastName: 'Hansen', birthDate: BORN_ON_CUTOFF, groupId: bears })
    // Left on 1 September 2024: with three years of retention its record may be deleted from 1 September 2027.
    const expired = addChild(db, 1, { firstName: 'Ida', lastName: 'Adler', leftOn: '2024-09-01' })
    const archived = addChild(db, 1, { firstName: 'Ben', lastName: 'Kurz', leftOn: '2024-09-02' })
    switchOn()
    return { changing, schoolChild, expired, archived }
  }

  it('applies the due group change and deregisters the school child in one run, and deletes no record', () => {
    const { changing, schoolChild, expired, archived } = threeDue()

    expect(runDaily(db, DAY_BEFORE, log)).toEqual({ applied: 0, moved: 0, deregistered: 0, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })
    expect(messages).toEqual([])

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 1, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    expect(row(changing)).toMatchObject({ groupId: mice, healthReviewSince: SCHOOL_START, leftOn: null })
    expect(history(changing)).toEqual([[null, bears, true], [SCHOOL_START, mice, true]])
    expect(row(schoolChild)).toMatchObject({ leftOn: DAY_BEFORE })
    // Past its retention period, and still there: only the Träger deletes it, by hand.
    expect(row(expired)).toMatchObject({ leftOn: '2024-09-01' })
    expect(row(archived)).toMatchObject({ leftOn: '2024-09-02' })
  })

  it('deletes nothing of a child who left in 2010 or an employee who left in 2020 (Review Focus 1)', () => {
    const child = addChild(db, 1, { firstName: 'Ida', lastName: 'Adler', leftOn: '2010-07-31' })
    const tina = addEmployee(db, 'Tina Test', { leftOn: '2020-06-30' })
    db.update(employees).set({ birthday: '04-12', personnelNumber: 'P-7' }).where(eq(employees.id, tina)).run()
    const account = addUser(db, 'tina', 'observer', tina)
    db.insert(timeRecords).values({
      employeeId: tina, date: '2020-06-15', start: 480, end: 960, source: 'self', createdAt: '2020-06-15T06:00:00.000Z',
    }).run()
    db.insert(balanceAdjustments).values([
      { employeeId: tina, date: '2020-05-31', minutes: 60, reason: 'Übertrag' },
      { employeeId: tina, date: '2020-06-30', minutes: -600, reason: 'Ausgezahlt', paidOut: true },
    ]).run()
    const everything = () => ({
      children: db.select().from(children).all(),
      employees: db.select().from(employees).all(),
      users: db.select().from(users).all(),
      timeRecords: db.select().from(timeRecords).all(),
      adjustments: db.select().from(balanceAdjustments).all(),
    })
    const before = everything()

    expect(runDaily(db, TODAY, log)).toEqual({ applied: 0, moved: 0, deregistered: 0, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })
    // Years later as well, and on the next day once more: the run deletes nothing after a period.
    runDaily(db, '2045-01-01', log)
    runDaily(db, '2045-01-02', log)

    expect(everything()).toEqual(before)
    expect(row(child)).toMatchObject({ leftOn: '2010-07-31' })
    expect(db.select().from(employees).where(eq(employees.id, tina)).get()).toMatchObject({ birthday: '04-12', personnelNumber: 'P-7' })
    expect(db.select().from(users).where(eq(users.id, account.id)).get()).toBeDefined()
    expect(messages.filter(message => message.level === 'error')).toEqual([])
  })

  it('deregisters a school child like any other, also when its leaving day is past the retention period', () => {
    // Switched on first: switching on would deregister it at once.
    switchOn()
    // School start 1 September 2023: the leaving day 31 August 2023 is past the retention period already.
    const longAgo = addChild(db, 1, { birthDate: '2017-03-01', entryDate: '2022-09-01', groupId: bears })

    expect(runDaily(db, TODAY, log)).toEqual({ applied: 0, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    // Deregistered and kept.
    expect(row(longAgo)).toMatchObject({ leftOn: '2023-08-31' })
  })

  it('does nothing in a second run on the same day', () => {
    threeDue()
    runDaily(db, SCHOOL_START, log)
    const after = { children: db.select().from(children).all(), changes: db.select().from(childGroupChanges).all() }
    messages = []

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 0, moved: 0, deregistered: 0, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    expect({ children: db.select().from(children).all(), changes: db.select().from(childGroupChanges).all() }).toEqual(after)
    expect(messages).toEqual([])
  })

  it('applies the group changes before it deregisters: a change on the school start day is still applied', () => {
    const id = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: bears })
    plan(id, mice, SCHOOL_START)
    switchOn()

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 1, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    // The other way round the leaving would have deleted the change as one after the leaving day.
    expect(history(id)).toEqual([[null, bears, true], [SCHOOL_START, mice, true]])
    expect(row(id)).toMatchObject({ groupId: mice, leftOn: DAY_BEFORE })
  })

  it('keeps a child that changes into a group for school children on its school start', () => {
    const hort = addGroup(db, 1, 'Hort')
    setGroupForSchoolChildren(db, hort, true)
    const id = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: bears })
    plan(id, hort, SCHOOL_START, true)
    switchOn()

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 1, moved: 0, deregistered: 0, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    expect(row(id)).toMatchObject({ groupId: hort, leftOn: null, contractReviewSince: SCHOOL_START })
  })

  it('handles every facility and deregisters only where the switch is on', () => {
    const krippe = addFacility(db, 'Krippe')
    const wichtel = addGroup(db, krippe, 'Wichtel')
    const here = addChild(db, 1, { birthDate: BORN_ON_CUTOFF, groupId: bears })
    const there = addChild(db, krippe, { birthDate: BORN_ON_CUTOFF, groupId: wichtel })
    const expiredThere = addChild(db, krippe, { leftOn: '2024-09-01' })
    switchOn()

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 0, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    expect(row(here)).toMatchObject({ leftOn: DAY_BEFORE })
    expect(row(there)).toMatchObject({ leftOn: null })
    expect(row(expiredThere)).toBeDefined()
  })

  it('logs the numbers only, never a name', () => {
    threeDue()

    runDaily(db, SCHOOL_START, log)

    expect(messages).toEqual([
      { level: 'info', text: 'Applied 1 group change(s).' },
      { level: 'info', text: 'Deregistered 1 school child(ren).' },
    ])
  })

  it('does the other parts when one fails, and names nobody in the log', () => {
    const { changing, schoolChild, expired } = threeDue()
    db.run(sql.raw(`CREATE TRIGGER fail_applying BEFORE UPDATE OF applied_at ON child_group_changes
      BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`))

    expect(runDaily(db, SCHOOL_START, log)).toEqual({ applied: 0, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

    // Nothing of the failed part is written; the other two are done.
    expect(row(changing)).toMatchObject({ groupId: bears, healthReviewSince: null })
    expect(history(changing)).toEqual([[null, bears, true], [SCHOOL_START, mice, false]])
    expect(row(schoolChild)).toMatchObject({ leftOn: DAY_BEFORE })
    expect(row(expired)).toBeDefined()
    const errors = messages.filter(message => message.level === 'error')
    expect(errors).toHaveLength(1)
    expect(errors[0]!.text).toContain('Applying planned group changes failed')
    for (const name of ['Lena', 'Meier', 'Ole', 'Hansen', 'Ida', 'Adler']) {
      for (const message of messages) expect(message.text).not.toContain(name)
    }

    // Once the trouble is over, the next run catches up.
    db.run(sql.raw('DROP TRIGGER fail_applying'))
    expect(runDaily(db, '2027-09-02', log)).toMatchObject({ applied: 1, moved: 0, deregistered: 0 })
    expect(row(changing)).toMatchObject({ groupId: mice, healthReviewSince: SCHOOL_START })
  })

  describe('tablet unlocks', () => {
    const unlockAt = (now: Date) => {
      const employeeId = addEmployee(db, 'Anna')
      setTimeTrackingFrom(db, 1, '2026-10-01')
      setPin(db, 1, employeeId, '123456')
      const tablet = addUser(db, 'tablet', 'terminal')
      unlockChildren(db, { id: tablet.id, facilityId: 1 }, employeeId, '123456', now)
    }

    it('deletes expired tablet unlocks and keeps the others', () => {
      unlockAt(new Date('2026-10-13T08:00:00.000Z'))

      // Lock time 2 minutes plus 30 seconds of grace.
      expect(runDaily(db, TODAY, log, new Date('2026-10-13T08:02:00.000Z'))).toMatchObject({ unlocksDeleted: 0 })
      expect(db.select().from(terminalUnlocks).all()).toHaveLength(1)
      expect(runDaily(db, TODAY, log, new Date('2026-10-13T08:03:00.000Z'))).toEqual({ applied: 0, moved: 0, deregistered: 0, unlocksDeleted: 1, accessLogDeleted: 0, undoStepsDeleted: 0 })
      expect(db.select().from(terminalUnlocks).all()).toEqual([])
      expect(messages).toEqual([{ level: 'info', text: 'Deleted 1 expired tablet unlock(s).' }])
    })

    it('still does the other parts when deleting unlocks fails', () => {
      unlockAt(new Date('2026-10-13T08:00:00.000Z'))
      const { expired } = threeDue()
      db.run(sql.raw(`CREATE TRIGGER fail_unlocks BEFORE DELETE ON terminal_unlocks
        BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`))
      messages = []

      expect(runDaily(db, SCHOOL_START, log, new Date('2027-09-01T08:00:00.000Z'))).toEqual({ applied: 1, moved: 0, deregistered: 1, unlocksDeleted: 0, accessLogDeleted: 0, undoStepsDeleted: 0 })

      expect(row(expired)).toBeDefined()
      expect(db.select().from(terminalUnlocks).all()).toHaveLength(1)
      expect(messages.filter(message => message.level === 'error').map(message => message.text.includes('Deleting expired tablet unlocks failed')))
        .toEqual([true])
    })
  })
})
