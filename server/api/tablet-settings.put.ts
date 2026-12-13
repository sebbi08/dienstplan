import { tabletSettingsSchema } from '../schemas'
import { getTabletSettings, setTabletSettings } from '../services/tabletSettings'
import { logAccess } from '../services/accessLog'

/** The Leitung or Träger sets the tablet settings of the facility they work in; answers them as they are afterwards. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'settings.facility')
  setTabletSettings(useDb(), admin.facilityId, await readValidatedBody(event, tabletSettingsSchema.parse))
  logAccess(useDb(), admin, { action: 'access.rights', detail: 'Tablet-Einstellungen' })
  return getTabletSettings(useDb(), admin.facilityId)
})
