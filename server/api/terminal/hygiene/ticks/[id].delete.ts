import { idParams } from '../../../../schemas'
import { tabletHygienePerson, undoTabletHygieneTick } from '../../../../services/hygiene'

/** Takes a tick back at the tablet: the person's own of today, or anyone's with „Hygieneplan bearbeiten“. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const employeeId = tabletHygienePerson(db, terminal, await hygieneSession(event))
  return undoTabletHygieneTick(db, terminal, employeeId, id)
})
