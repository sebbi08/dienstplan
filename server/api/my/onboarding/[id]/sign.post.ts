import { ONBOARDING_LIMITS } from '../../../../../shared/domain/onboarding'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../../lib/documentHttp'
import { idParams, onboardingSignFields } from '../../../../schemas'
import { signOnboardingStep } from '../../../../services/onboarding'
import { accountSigner } from '../../../../services/signRequests'

/** Signs one step of an Einarbeitungs-Checkliste with the drawn signature and the own account. */
export default defineServiceHandler(async (event) => {
  const signer = accountSigner(await requireUser(event))
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  assertUploadLength(getRequestHeader(event, 'content-length'), ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const parts = await readUploadParts(event, ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const { file, fields } = parseUploadParts(parts, onboardingSignFields)
  signOnboardingStep(useDb(), signer, id, file.data, fields.explainerId)
  return { ok: true }
})
