import { idParams } from '../../../schemas'
import { listCareFeeLetters } from '../../../services/careFees'

/** The printed „Betreuungskosten-Bescheinigungen“ of a child for the dialog (Leitung and Träger, office only). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return listCareFeeLetters(useDb(), viewer, id)
})
