import { careFeeMonthModeSchema } from '../../schemas'
import { setCareFeeMonthMode } from '../../services/careFees'

/** „Eintritts- und Austrittsmonat“: voller Monat, ab dem 15. halber Monat or tagesgenau. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  const { monthMode } = await readValidatedBody(event, careFeeMonthModeSchema.parse)
  return { monthMode: setCareFeeMonthMode(useDb(), admin.facilityId, monthMode) }
})
