import { and, eq, gte, inArray, isNull } from 'drizzle-orm'
import { addDays } from '../../shared/domain/dates'
import { can } from '../../shared/domain/permissions'
import { employmentStart } from '../../shared/domain/targets'
import type { IsoDate } from '../../shared/domain/types'
import type { MyOpenItemsDto, SessionUser } from '../../shared/types/api'
import type { Db } from '../db/client'
import { employees, leaveRequests, notifications } from '../db/schema'
import { unconfirmedAttendance } from './eventRequirements'
import { openKnowledgeCount } from './knowledge'
import { getMyLeaveForfeitNotice } from './leaveForfeit'
import { getLeaveSettings, LEAVE_DECISION_DAYS, unseenDecision } from './leaveRequests'
import { loadEmployee } from './queries'
import { getEmployeeRequirements } from './requirements'
import { mySignRequestCount, signRequestCounts } from './signRequests'
import { listMyTalks } from './staffTalks'
import { openVacationStamps } from './vacationStamps'

// How long a decision on an own leave request shows as news (kept with the leave requests, leaveRequests.ts).
export { LEAVE_DECISION_DAYS }

/** A Pflichttermin never entered counts as open only after the person's first weeks (time to bring the proofs). */
export const NEW_STAFF_GRACE_DAYS = 28

/** The person who asks: the account with its linked employee, its active facility and home group. */
export type OpenItemsViewer = SessionUser & { homeGroupId?: number | null }

/** The own to-dos of the account's linked employee (the facility's parts are added by myOpenItems). */
type OwnOpenItems = Omit<MyOpenItemsDto, 'leaveToDecide' | 'signOverdueAll' | 'signReturned' | 'signDeclined' | 'attendance' | 'vacationStamps'>

/** Nothing open: an account without a linked employee has no own to-dos. */
const NOTHING: OwnOpenItems = {
  knowledge: 0, sign: 0, signOverdue: 0, selfAssessments: 0, leaveDecisions: 0, leaveNotice: false, requirements: 0, changes: 0,
}

/**
 * „Offen für dich“ – everything the phone's one number („Menü (n)“) stands for, each counted by the service that owns it
 * (the same counts as the menu and the pages behind the links). For the account's own linked employee: entries of
 * „Wissen“ to confirm, requests to sign (and how many of them are overdue), self-assessments to fill in, decisions on own
 * leave requests of the last 14 days not yet seen on „Mein Urlaub“ (decisionSeenAt, leaveRequests.ts
 * markLeaveDecisionsSeen), the notice on remaining leave still to read, own mandatory appointments that are overdue (one
 * never entered only after the first 4 weeks of employment, so a new person is not greeted with every kind at once) and
 * unread messages about changed duties. Only the person's own items, never anyone else's; none without a linked
 * employee. Besides, in the active facility (also without a linked employee): the open leave requests a planner decides
 * (the „Kalender & Urlaub“ count), for whoever sends requests to sign (signRequests.manage, the „Mitarbeitende“ count) the
 * overdue ones and the recipients who signed or declined since the account last opened Mitarbeitende → Unterschriften, and for whoever enters Pflichttermine and edits the calendar (Leitung, Träger) the Pflichttermin
 * appointments whose attendance is still to be confirmed („Teilnahme bestätigen“, from their last day on); for whoever
 * sees the Zeiterfassung each day stamped on Urlaub until it is given back or acknowledged (vacationStamps.ts).
 */
export function myOpenItems(db: Db, viewer: OpenItemsViewer, today: IsoDate): MyOpenItemsDto {
  const own = ownOpenItems(db, viewer, today)
  const facilityId = viewer.facilityId
  const unconfirmed = facilityId !== null && can(viewer.permissions, 'employees.edit') && can(viewer.permissions, 'calendar.edit')
    ? unconfirmedAttendance(db, facilityId, today)
    : []
  const leaveToDecide = getLeaveSettings(db, viewer).openCount
  const sender = facilityId !== null && can(viewer.permissions, 'signRequests.manage')
    ? signRequestCounts(db, { ...viewer, facilityId }, today)
    : { overdue: 0, signReturned: 0, signDeclined: 0 }
  const items: MyOpenItemsDto = {
    ...own, leaveToDecide, signOverdueAll: sender.overdue, signReturned: sender.signReturned, signDeclined: sender.signDeclined,
  }
  const first = unconfirmed[0]
  const withAttendance = first ? { ...items, attendance: { count: unconfirmed.length, eventId: first.id, year: Number(first.date.slice(0, 4)) } } : items
  // Whoever sees the Zeiterfassung (Leitung, Träger): the days stamped on Urlaub not handled yet, one line each.
  const vacationStamps = openVacationStamps(db, viewer, today)
  return vacationStamps.length ? { ...withAttendance, vacationStamps } : withAttendance
}

function ownOpenItems(db: Db, viewer: OpenItemsViewer, today: IsoDate): OwnOpenItems {
  const employeeId = viewer.employeeId
  if (employeeId === null) return NOTHING
  const employee = db.select({ facilityId: employees.facilityId }).from(employees).where(eq(employees.id, employeeId)).get()
  if (!employee) return NOTHING
  const knowledge = can(viewer.permissions, 'knowledge.view') && viewer.facilityId !== null
    ? openKnowledgeCount(db, { ...viewer, facilityId: viewer.facilityId })
    : 0
  const sign = mySignRequestCount(db, employeeId, today)
  const selfAssessments = can(viewer.permissions, 'talks.own')
    ? listMyTalks(db, viewer).flatMap(talk => talk.forms).filter(form => form.role === 'self' && form.state === 'released').length
    : 0
  const since = addDays(today, -LEAVE_DECISION_DAYS)
  const leaveDecisions = can(viewer.permissions, 'leave.request')
    ? db.select({ id: leaveRequests.id }).from(leaveRequests).where(and(
        eq(leaveRequests.employeeId, employeeId), inArray(leaveRequests.status, ['approved', 'rejected']), gte(leaveRequests.decidedAt, since),
        unseenDecision,
      )).all().length
    : 0
  const start = employmentStart(loadEmployee(db, employeeId)!.info)
  const settled = start !== null && addDays(start, NEW_STAFF_GRACE_DAYS) <= today
  const requirements = getEmployeeRequirements(db, employee.facilityId, employeeId, today).kinds
    .filter(kind => kind.state === 'overdue' || (kind.state === 'missing' && settled)).length
  return {
    knowledge,
    sign: sign.count,
    signOverdue: sign.overdue,
    selfAssessments,
    leaveDecisions,
    leaveNotice: getMyLeaveForfeitNotice(db, viewer, today) !== null,
    requirements,
    changes: db.select({ id: notifications.id }).from(notifications)
      .where(and(eq(notifications.employeeId, employeeId), isNull(notifications.readAt))).all().length,
  }
}

