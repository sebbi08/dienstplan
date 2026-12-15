import type { PrivacyTemplateKind } from '../../shared/domain/privacyTemplates'

/**
 * The Träger's privacy printouts (Mehr → Datenschutz & Löschen → Datenschutzhinweise): the Art. 13 templates by kind
 * (/admin/print/privacy/parents …). Opened in a new tab, printed or saved as PDF like every print view.
 */
export const PRIVACY_PRINT_PATH = '/admin/print/privacy'

export const privacyPrintPath = (kind: PrivacyTemplateKind): string => `${PRIVACY_PRINT_PATH}/${kind}`
