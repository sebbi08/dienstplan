import { ONBOARDING_LIMITS } from '../../../../../shared/domain/onboarding'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../../lib/documentHttp'
import { idParams, onboardingSignFields } from '../../../../schemas'
import { signOnboardingStep } from '../../../../services/onboarding'
import { fileOnboardingPdfLater } from '../../../../services/onboardingPdf'
import { tabletSigner } from '../../../../services/signUnlock'

/** Signs one step of an Einarbeitungs-Checkliste with the drawn signature, at the tablet unlocked for signing; the last signature files the PDF. */
export default defineServiceHandler(async (event) => {
  const terminal = await requireTerminal(event)
  const token = await signUnlockToken(event)
  tabletSigner(useDb(), terminal, token)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  assertUploadLength(getRequestHeader(event, 'content-length'), ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const parts = await readUploadParts(event, ONBOARDING_LIMITS.signatureBytes, 'onboarding_signature_too_large')
  const { file, fields } = parseUploadParts(parts, onboardingSignFields)
  // Checked again after the upload.
  const change = signOnboardingStep(useDb(), tabletSigner(useDb(), terminal, token), id, file.data, fields.explainerId, fields.fingerprint)
  fileOnboardingPdfLater(useDb(), change, renderHtmlPdf)
  return { ok: true }
})
