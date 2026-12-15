import { privacyTemplateFacts } from '../services/privacyNotice'

/**
 * What the Träger's print templates (Datenschutzinformation nach Art. 13 DSGVO, Verzeichnis der Verarbeitungstätigkeiten)
 * fill in: the facility's name and retention periods, the Löschfrist of the child records and the link to the privacy notice.
 */
export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'settings.retention')
  return privacyTemplateFacts(useDb(), provider.facilityId)
})
