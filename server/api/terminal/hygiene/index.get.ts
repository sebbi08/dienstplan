import { tabletHygienePerson, tabletHygieneView } from '../../../services/hygiene'

/** The tablet's „Hygieneplan“ for the person who opened it with name and PIN (403 hygiene_locked otherwise). */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const db = useDb()
  const employeeId = tabletHygienePerson(db, terminal, await hygieneSession(event))
  return tabletHygieneView(db, terminal, employeeId)
})
