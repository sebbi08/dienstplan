import { leavePlanningQuery } from '../schemas'
import { getLeavePlanning, getLeavePlanningSummary } from '../services/leaveRequests'

/**
 * „Kalender & Urlaub“ for a leave planner: the people on leave per day, the limit and the open requests to decide, with
 * the year calendar of leave and open requests – without it with `?summary=1` (whoever edits the calendar has it from
 * /api/calendar, with the Termine).
 */
export default defineServiceHandler(async (event) => {
  // Managers only; the service also checks that the account is responsible for leave planning.
  const user = await requirePermission(event, 'leave.overview')
  const { year, summary } = await getValidatedQuery(event, leavePlanningQuery.parse)
  const db = useDb()
  return summary ? getLeavePlanningSummary(db, user, user.facilityId, year) : getLeavePlanning(db, user, user.facilityId, year)
})
