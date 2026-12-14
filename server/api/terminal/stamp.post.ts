import { terminalStampSchema } from '../../schemas'
import { preparePinCheck, terminalStamp } from '../../services/terminal'
import { endUnlockOfOthers } from '../../services/tabletUnlock'

export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const { employeeId, pin, action } = await readValidatedBody(event, terminalStampSchema.parse)
  await preparePinCheck(useDb(), employeeId, pin)
  const record = terminalStamp(useDb(), terminal.facilityId, employeeId, pin, action)
  // Someone else stamped: an unlock of the child records left on the start page ends (endUnlockOfOthers).
  endUnlockOfOthers(useDb(), terminal.id, employeeId)
  // The tablet's clock difference of an offline Kommt is for Leitung and Träger only.
  return { ...record, clockSkewMinutes: null }
})
