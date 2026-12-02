import type { CalendarEventAudienceDto } from '../../../shared/types/api'
import { calendarEventAudienceQuery } from '../../schemas'
import { calendarEventAudience } from '../../services/calendar'
import { assertClosureRequirementRight } from '../../services/closureRequirement'

/**
 * „Für wen gilt er?“ of a Schließzeit's Pflichttermin („Ist ein Pflichttermin“, closureRequirement.ts): the facility's
 * groups and staff as the Termin dialog offers them, for whoever may set it – the closures right, and (checked by the
 * service, 403 closure_requirement_forbidden) the Pflichttermin right and the plan right; the calendar right is not needed.
 */
export default defineServiceHandler(async (event): Promise<CalendarEventAudienceDto> => {
  const admin = await requirePermission(event, 'closures.manage')
  assertClosureRequirementRight(admin)
  const { eventId } = await getValidatedQuery(event, calendarEventAudienceQuery.parse)
  return calendarEventAudience(useDb(), admin.facilityId, undefined, eventId ?? null)
})
