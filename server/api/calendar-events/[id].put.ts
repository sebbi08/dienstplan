import { todayIso } from '../../../shared/domain/dates'
import { can } from '../../../shared/domain/permissions'
import type { CalendarEventSaveResultDto } from '../../../shared/types/api'
import { calendarEventSchema, idParams } from '../../schemas'
import { assertCurrentEventClient, updateCalendarEvent } from '../../services/calendar'

/** A page from before „Wer sieht den Termin?“ gets a clear message (reload) instead of a bare 400. */
const eventBody = (body: unknown) => calendarEventSchema.parse(assertCurrentEventClient(body))

/**
 * A „Pflichttermin“ only for whoever may also enter Pflichttermine (employees.edit), one whose Fortbildung goes into the
 * plan only for whoever may also edit the plan (plan.edit); the service says 403 otherwise. Answers what changed in the plan.
 */
export default defineServiceHandler(async (event): Promise<CalendarEventSaveResultDto> => {
  const admin = await requirePermission(event, 'calendar.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const planEntries = updateCalendarEvent(useDb(), admin.facilityId, id, await readValidatedBody(event, eventBody), {
    mayRecord: can(admin.permissions, 'employees.edit'), mayPlan: can(admin.permissions, 'plan.edit'), actor: admin, today: todayIso(),
  })
  return { ok: true, id, planEntries }
})
