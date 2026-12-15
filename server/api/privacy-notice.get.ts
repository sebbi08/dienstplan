import { getPrivacyNotice } from '../services/privacyNotice'

/**
 * The link to the Träger's privacy notice (Art. 12–14 DSGVO) for the login page, the tablet's start page and the menu:
 * no session needed – the login page shows it before anyone signs in, and it holds nothing but a public address.
 */
export default defineServiceHandler(() => getPrivacyNotice(useDb()))
