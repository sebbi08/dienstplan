import { careFeeSettings } from '../../services/careFees'

/** Einstellungen → Kinder → Betreuungsformen: the month rule and the prices of every care type (Leitung and Träger). */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  return careFeeSettings(useDb(), admin.facilityId)
})
