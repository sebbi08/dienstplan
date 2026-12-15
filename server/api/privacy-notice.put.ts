import { privacyNoticeSchema } from '../schemas'
import { setPrivacyNotice } from '../services/privacyNotice'

/** The Träger stores the link to its privacy notice (one for all facilities); answers it as the pages show it. */
export default defineServiceHandler(async (event) => {
  await requirePermission(event, 'settings.retention', { facility: 'none' })
  const body = await readValidatedBody(event, privacyNoticeSchema.parse)
  return setPrivacyNotice(useDb(), body)
})
