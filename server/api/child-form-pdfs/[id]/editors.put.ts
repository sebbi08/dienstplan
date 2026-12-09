import { childFormEditorsSchema, idParams } from '../../../schemas'
import { setChildFormPdfEditors } from '../../../services/childFormPdfs'

/** „Mitarbeiter freischalten“: sets the employees unlocked for the PDF observation (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { employeeIds } = await readValidatedBody(event, childFormEditorsSchema.parse)
  return setChildFormPdfEditors(useDb(), viewer, id, employeeIds)
})
