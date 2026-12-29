import { ONBOARDING_LIMITS } from '../../../../../shared/domain/onboarding'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../../lib/documentHttp'
import { idParams, onboardingSignFields } from '../../../../schemas'
import { signOnboardingStep } from '../../../../services/onboarding'
import { tabletSigner } from '../../../../services/signUnlock'

/** Signs one step of an Einarbeitungs-Checkliste with the drawn signature, at the tablet unlocked for signing. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const token = await signUnlockToken(event)
  tabletSigner(useDb(), terminal, token)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  assertUploadLength(getRequestHeader(event, 'content-length'), ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const parts = await readUploadParts(event, ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const { file, fields } = parseUploadParts(parts, onboardingSignFields)
  // Checked again after the upload.
  signOnboardingStep(useDb(), tabletSigner(useDb(), terminal, token), id, file.data, fields.explainerId)
  return { ok: true }
})
