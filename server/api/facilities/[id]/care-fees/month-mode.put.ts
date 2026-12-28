import { careFeeMonthModeSchema, idParams } from '../../../../schemas'
import { setCareFeeMonthMode } from '../../../../services/careFees'
import { assertFacilityInReach } from '../../../../services/facilities'

/** The facility's „Eintritts- und Austrittsmonat“: voller Monat, ab dem 15. halber Monat or tagesgenau; who may: as the prices. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'settings.facility', { facility: 'none' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  // The facility first: the answer to another facility never depends on the body.
  assertFacilityInReach(db, user, id)
  const { monthMode } = await readValidatedBody(event, careFeeMonthModeSchema.parse)
  return { monthMode: setCareFeeMonthMode(db, id, monthMode) }
})
