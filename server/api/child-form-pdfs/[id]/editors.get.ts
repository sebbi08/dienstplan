import { idParams } from '../../../schemas'
import { listChildFormPdfEditors } from '../../../services/childFormPdfs'

/** The employees unlocked for the PDF observation (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  return listChildFormPdfEditors(useDb(), viewer, id)
})
