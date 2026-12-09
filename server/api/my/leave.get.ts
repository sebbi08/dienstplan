import { todayIso } from '../../../shared/domain/dates'
import type { MyLeaveAccountDto } from '../../../shared/types/api'
import { ServiceError } from '../../lib/errors'
import { yearQuery } from '../../schemas'
import { eventAudienceOf } from '../../services/calendar'
import { getLeaveAccount } from '../../services/leave'
import { myLeaveForfeitInfo } from '../../services/leaveForfeit'

export default defineServiceHandler(async (event): Promise<MyLeaveAccountDto> => {
  const user = await requireUser(event)
  if (user.employeeId === null) throw new ServiceError(403, 'no_employee')
  const { year } = await getValidatedQuery(event, yearQuery.parse)
  const today = todayIso()
  // The own Sonderurlaub with its reasons (only the employee themselves, from the session), and what lapses when (the
  // short line „Noch frei: …“); appointment titles as the person sees the appointments.
  return { ...getLeaveAccount(useDb(), user.employeeId, year, today, true, eventAudienceOf(useDb(), user)), ...myLeaveForfeitInfo(useDb(), user.employeeId, year, today) }
})
