import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, leaveRequests } from '../../server/db/schema'
import { applyToCells, setEntryGroup } from '../../server/services/entries'
import {
  createLeaveRequest, decideLeaveRequest, listMyLeaveRequests, markLeaveDecisionsSeen, previewLeaveRequest, setLeaveModule,
} from '../../server/services/leaveRequests'
import { myOpenItems } from '../../server/services/openItems'
import { getMyPlan } from '../../server/services/plan'
import { loadEntries } from '../../server/services/queries'
import { releaseMonth } from '../../server/services/release'
import type { MyPlanDto, SessionUser } from '../../shared/types/api'
import { addEmployee, addGroup, addUser, createTestDb, errorCode, makePlanner, templateId } from '../helpers/fixtures'

// 2026-11-02 is a Monday.
const today = '2026-10-07'

describe('own leave in „Mein Dienstplan“ and the decision as seen', () => {
  let db: Db
  let leitung: SessionUser
  let anna: number
  let annaUser: SessionUser
  let bertaUser: SessionUser

  beforeEach(() => {
    db = createTestDb()
    leitung = makePlanner(db, addUser(db, 'leitung', 'admin'))
    anna = addEmployee(db, 'Anna')
    annaUser = addUser(db, 'anna', 'observer', anna)
    bertaUser = addUser(db, 'berta', 'observer', addEmployee(db, 'Berta'))
    setLeaveModule(db, { enabled: true, plannerIds: [] })
  })

  const request = (user: SessionUser, from: string, to: string, kind: 'vacation' | 'overtime_off' = 'vacation') =>
    createLeaveRequest(db, user, { from, to, note: '', kind }, today)
  const shift = (date: string) => applyToCells(db, leitung, 1, [{ employeeId: anna, date }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
  const release = (at: string) => releaseMonth(db, leitung, 1, 2026, 11, new Date(at))
  const hints = (plan: MyPlanDto) => Object.fromEntries(plan.days.filter(day => day.leaveHint).map(day => [day.date, day.leaveHint]))

  it('marks the working days of an open request as „beantragt“, of both kinds, never another person\'s', () => {
    for (const date of ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']) shift(date)
    release('2026-10-01T10:00:00Z')
    request(annaUser, '2026-11-02', '2026-11-03')
    request(annaUser, '2026-11-06', '2026-11-08', 'overtime_off')
    request(bertaUser, '2026-11-04', '2026-11-04')
    expect(hints(getMyPlan(db, annaUser, 2026, 11, today))).toEqual({
      '2026-11-02': { status: 'open', kind: 'vacation' },
      '2026-11-03': { status: 'open', kind: 'vacation' },
      // Friday only: the weekend is no working day.
      '2026-11-06': { status: 'open', kind: 'overtime_off' },
    })
  })

  it('says „genehmigt – wird noch eingetragen“ until the month is released again, then the plan shows the leave', () => {
    for (const date of ['2026-11-02', '2026-11-03']) shift(date)
    release('2026-10-01T10:00:00Z')
    const id = request(annaUser, '2026-11-02', '2026-11-03')
    decideLeaveRequest(db, leitung, 1, id, { approve: true, note: '', overwrite: true })
    expect(loadEntries(db, { employeeId: anna }).map(entry => entry.codeKey)).toEqual(['vacation', 'vacation'])
    const before = getMyPlan(db, annaUser, 2026, 11, today)
    expect(hints(before)).toEqual({
      '2026-11-02': { status: 'approved', kind: 'vacation' },
      '2026-11-03': { status: 'approved', kind: 'vacation' },
    })
    // The plan itself stays as released (the duty), only the hint is added.
    expect(before.days.find(day => day.date === '2026-11-02')!.entries.map(entry => entry.shortLabel)).toEqual(['M'])
    release('2026-10-02T10:00:00Z')
    expect(hints(getMyPlan(db, annaUser, 2026, 11, today))).toEqual({})
  })

  it('shows no hint for a rejected or withdrawn request, nor for approved leave the Leitung removed again', () => {
    for (const date of ['2026-11-02', '2026-11-03', '2026-11-04']) shift(date)
    release('2026-10-01T10:00:00Z')
    decideLeaveRequest(db, leitung, 1, request(annaUser, '2026-11-02', '2026-11-02'), { approve: false, note: '', overwrite: false })
    const approved = request(annaUser, '2026-11-03', '2026-11-03')
    decideLeaveRequest(db, leitung, 1, approved, { approve: true, note: '', overwrite: true })
    // The Leitung plans a duty there again (before releasing): the plan does not hold the leave any more.
    shift('2026-11-03')
    expect(hints(getMyPlan(db, annaUser, 2026, 11, today))).toEqual({})
  })

  it('names the home group and the group a duty counts for', () => {
    const krippe = addGroup(db, 1, 'Krippe')
    const kiga = addGroup(db, 1, 'Kindergarten')
    const carla = addEmployee(db, 'Carla', { groupId: krippe })
    const carlaUser = addUser(db, 'carla', 'observer', carla)
    applyToCells(db, leitung, 1, [{ employeeId: carla, date: '2026-11-02' }], 'replace', { kind: 'shift', templateId: templateId(db, 'M') })
    const entry = loadEntries(db, { employeeId: carla })[0]!
    setEntryGroup(db, leitung, 1, entry.id, kiga)
    release('2026-10-01T10:00:00Z')
    const plan = getMyPlan(db, carlaUser, 2026, 11, today)
    expect(plan.homeGroupName).toBe('Krippe')
    expect(plan.days.find(day => day.date === '2026-11-02')!.entries.map(row => row.groupName)).toEqual(['Kindergarten'])
    expect(getMyPlan(db, annaUser, 2026, 11, today).homeGroupName).toBeNull()
  })

  it('drops „Rückmeldung zu deinem Urlaubsantrag“ once „Mein Urlaub“ was opened after the decision', () => {
    const decided = new Date('2026-10-05T10:00:00.000Z')
    const id = request(annaUser, '2026-11-02', '2026-11-03')
    const other = request(annaUser, '2026-11-09', '2026-11-10')
    // Opened before any decision: nothing to mark.
    expect(markLeaveDecisionsSeen(db, annaUser, new Date('2026-10-04T10:00:00.000Z'))).toEqual({ seen: 0 })
    decideLeaveRequest(db, leitung, 1, id, { approve: false, note: '', overwrite: false }, decided)
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(1)
    // Berta opening her page changes nothing for Anna.
    expect(markLeaveDecisionsSeen(db, bertaUser, new Date('2026-10-06T10:00:00.000Z'))).toEqual({ seen: 0 })
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(1)
    expect(markLeaveDecisionsSeen(db, annaUser, new Date('2026-10-06T10:00:00.000Z'))).toEqual({ seen: 1 })
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(0)
    // Seen once is enough: opening again marks nothing new.
    expect(markLeaveDecisionsSeen(db, annaUser, new Date('2026-10-06T11:00:00.000Z'))).toEqual({ seen: 0 })
    // A later decision counts again until seen.
    decideLeaveRequest(db, leitung, 1, other, { approve: false, note: '', overwrite: false }, new Date('2026-10-07T08:00:00.000Z'))
    expect(myOpenItems(db, annaUser, today).leaveDecisions).toBe(1)
    // The 14 days stay as the fallback for a decision never seen.
    expect(myOpenItems(db, annaUser, '2026-10-30').leaveDecisions).toBe(0)
    const row = db.select().from(leaveRequests).where(eq(leaveRequests.id, id)).get()!
    expect(row.decisionSeenAt).toBe('2026-10-06T10:00:00.000Z')
  })

  it('leaves the balance out of the Überstundenfrei preview while the hours account is not set up', () => {
    shift('2026-11-02')
    const olga = addEmployee(db, 'Olga', { validFrom: '2015-08-01' })
    const olgaUser = addUser(db, 'olga', 'observer', olga)
    const preview = previewLeaveRequest(db, olgaUser, '2026-11-03', '2026-11-03', today, 'overtime_off')
    expect(preview.minutesTaken).toBe(468)
    expect(preview).not.toHaveProperty('balanceAfter')
    db.update(employees).set({ balanceFrom: '2026-10-01' }).where(eq(employees.id, olga)).run()
    expect(previewLeaveRequest(db, olgaUser, '2026-11-03', '2026-11-03', today, 'overtime_off')).toHaveProperty('balanceAfter')
  })

  it('marks a fresh unseen decision in the own list (shown on top of „Mein Urlaub“) until it is seen', () => {
    const id = request(annaUser, '2026-11-02', '2026-11-03')
    const open = request(annaUser, '2026-11-09', '2026-11-10')
    decideLeaveRequest(db, leitung, 1, id, { approve: false, note: 'Teamfahrt', overwrite: false }, new Date('2026-10-05T10:00:00.000Z'))
    const fresh = (on: string) => Object.fromEntries(listMyLeaveRequests(db, annaUser, on).map(row => [row.id, !!row.newDecision]))
    expect(fresh(today)).toEqual({ [id]: true, [open]: false })
    // After 14 days it is no news any more.
    expect(fresh('2026-10-30')).toEqual({ [id]: false, [open]: false })
    markLeaveDecisionsSeen(db, annaUser, new Date('2026-10-07T10:00:00.000Z'))
    expect(fresh(today)).toEqual({ [id]: false, [open]: false })
  })

  it('needs a linked employee to mark decisions as seen', () => {
    expect(errorCode(() => markLeaveDecisionsSeen(db, leitung, new Date()))).toBe('no_employee')
  })
})
