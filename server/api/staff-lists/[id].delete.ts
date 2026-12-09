import { idParams } from '../../schemas'
import { deleteStaffList } from '../../services/staffLists'

/** „Löschen“ of a list (employees.edit; „Mitarbeiter ansehen“ alone only opens, prints and downloads). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  deleteStaffList(useDb(), viewer.facilityId, id)
  return { ok: true }
})
