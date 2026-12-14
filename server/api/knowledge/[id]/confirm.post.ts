import { idParams, knowledgeConfirmSchema } from '../../../schemas'
import { confirmKnowledge } from '../../../services/knowledge'
import { preparePinCheck } from '../../../services/terminal'

/**
 * „Gelesen und verstanden“: at the facility's tablet a person of its list with their PIN (the same attempts and lock as
 * stamping), with an own account its linked employee.
 */
export default defineServiceHandler(async (event) => {
  const reader = await requirePermission(event, 'knowledge.view', { allowTerminal: true, facility: 'active' })
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const body = await readValidatedBody(event, knowledgeConfirmSchema.parse)
  // At the tablet the service checks the PIN: its scrypt runs in the thread pool first (an account's PIN is ignored).
  if (body.employeeId !== undefined && body.pin !== undefined) {
    await preparePinCheck(useDb(), body.employeeId, body.pin)
  }
  return confirmKnowledge(useDb(), await withHomeGroup(event, reader), id, body)
})
