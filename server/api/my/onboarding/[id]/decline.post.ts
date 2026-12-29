import { idParams } from '../../../../schemas'
import { declineOnboardingStep } from '../../../../services/onboarding'
import { accountSigner } from '../../../../services/signRequests'

/** „Habe ich nicht erklärt“: the new person names somebody else. */
export default defineServiceHandler(async (event) => {
  const signer = accountSigner(await requireUser(event))
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  declineOnboardingStep(useDb(), signer, id)
  return { ok: true }
})
