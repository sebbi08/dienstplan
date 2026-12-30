import { incomingChildren } from '../../services/plannedMoves'

/**
 * The children planned to move into the active facility, for the planning of Leitung and Träger in the office: name, birth
 * date, day, group and the facility they come from – nothing else of the record, which is not here yet.
 */
export default defineServiceHandler(async (event) => {
  const manager = await requireChildPermission(event, 'children.manage', { office: true })
  return incomingChildren(useDb(), manager)
})
