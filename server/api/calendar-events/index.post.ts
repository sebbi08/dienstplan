import { can } from '../../../shared/domain/permissions'
import type { CalendarEventSaveResultDto } from '../../../shared/types/api'
import { calendarEventSchema } from '../../schemas'
import { assertCurrentEventClient, createCalendarEvent } from '../../services/calendar'

/** A page from before „Wer sieht den Termin?“ gets a clear message (reload) instead of a bare 400. */
const eventBody = (body: unknown) => calendarEventSchema.parse(assertCurrentEventClient(body))

/**
 * A „Pflichttermin“ only for whoever may also enter Pflichttermine (employees.edit), „im Dienstplan eintragen“ only for
 * whoever may also edit the plan (plan.edit); the service says 403 otherwise. Answers what went into the plan.
 */
export default defineServiceHandler(async (event): Promise<CalendarEventSaveResultDto> => {
  const admin = await requirePermission(event, 'calendar.edit')
  const created = createCalendarEvent(useDb(), admin.facilityId, await readValidatedBody(event, eventBody), {
    mayRecord: can(admin.permissions, 'employees.edit'), mayPlan: can(admin.permissions, 'plan.edit'), actor: admin,
  })
  return { ok: true, id: created.id, planEntries: created.planEntries ?? null }
})
