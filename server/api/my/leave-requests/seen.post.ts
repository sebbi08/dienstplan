import { markLeaveDecisionsSeen } from '../../../services/leaveRequests'

/**
 * „Mein Urlaub“ opened: the decisions on the own leave requests count as seen, so „Rückmeldung zu deinem Urlaubsantrag“
 * leaves „Offen für dich“. Only the employee themselves (the session's employee link).
 */
export default defineServiceHandler(async (event): Promise<{ seen: number }> => {
  const user = await requireUser(event)
  return markLeaveDecisionsSeen(useDb(), user)
})
