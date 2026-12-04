import { todayIso } from '../../../shared/domain/dates'
import { withMyPlannedRequirements } from '../../services/eventRequirements'
import { getMyRequirements } from '../../services/requirements'

/**
 * The viewer's own mandatory appointments and trainings, read-only (403 no_employee without a linked employee), with
 * „fällig“ and the next Pflichttermin appointment planned for them („geplant am …“, as in the employee list).
 */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const db = useDb()
  const today = todayIso()
  return withMyPlannedRequirements(db, user, getMyRequirements(db, user, today), today)
})
