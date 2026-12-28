import { careFeeMonthModeSchema, idParams } from '../../../../schemas'
import { setCareFeeMonthMode } from '../../../../services/careFees'
import { assertFacilityInReach } from '../../../../services/facilities'

/** The facility's „Eintritts- und Austrittsmonat“: voller Monat, ab dem 15. halber Monat or tagesgenau; who may: as the prices. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { monthMode } = await readValidatedBody(event, careFeeMonthModeSchema.parse)
  const db = useDb()
  assertFacilityInReach(db, user, id)
  return { monthMode: setCareFeeMonthMode(db, id, monthMode) }
})
