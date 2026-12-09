import { listStaffLists } from '../../services/staffLists'

/** Mitarbeitende → „Listen“: the facility's saved lists (everyone with the tab sees all of them). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  return listStaffLists(useDb(), viewer.facilityId, viewer.permissions)
})
