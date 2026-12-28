import { idParams } from '../../schemas'
import { getCareFeeLetter } from '../../services/careFees'

/** A printed „Betreuungskosten-Bescheinigung“ for its print page (Leitung and Träger, office only). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return getCareFeeLetter(useDb(), viewer, id)
})
