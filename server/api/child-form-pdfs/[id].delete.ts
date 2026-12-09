import { checkpointWal } from '../../db/client'
import { idParams } from '../../schemas'
import { deleteChildFormPdf } from '../../services/childFormPdfs'

/** Deletes a PDF observation (Leitung and Träger; checked by the service). */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteChildFormPdf(useDb(), viewer, id)
  checkpointWal(useSqlite())
  return { ok: true }
})
