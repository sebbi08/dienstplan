import { listOnboardingTemplates } from '../services/onboardingTemplates'

/** The facility's Vorlagen of Einarbeitungs-Checklisten in their order, only those in folders the viewer may use. */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  return listOnboardingTemplates(useDb(), viewer, viewer.facilityId)
})
