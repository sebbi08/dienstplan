import { hygieneTickSchema } from '../../../schemas'
import { tabletHygienePerson, tickHygieneTask } from '../../../services/hygiene'

/** „Erledigt“ at the tablet: the person of the open „Hygieneplan“ ticks a task, now or at the time typed. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const input = await readValidatedBody(event, hygieneTickSchema.parse)
  const db = useDb()
  const employeeId = tabletHygienePerson(db, terminal, await hygieneSession(event))
  return tickHygieneTask(db, terminal, employeeId, input)
})
