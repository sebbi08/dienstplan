import { getLetterSettings } from '../../services/careFees'

/** Einstellungen → Einrichtung → „Briefe“ (Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  return getLetterSettings(useDb(), admin.facilityId)
})
