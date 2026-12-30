// The look and the words of data that is not for everybody. The texts are imported relative so a test can load this file.
import type { Audience } from '#shared/domain/visibility'
import { de } from '../locales/de'

/**
 * The colour of a block only some see: light yellow, never without its VisibilityBadge (the colour alone says nothing,
 * and amber also marks warnings, which carry a warning icon and amber text). Not on paper.
 */
export const RESTRICTED_TINT = 'bg-amber-50 ring-1 ring-amber-200 print:bg-transparent print:ring-0'

/** „Nur Leitung und Träger“; `withSelf` for data the person concerned sees too, `own` when that person reads it. */
export function visibilityLabel(audience: Audience, wording: keyof typeof de.visibility = 'only'): string {
  return de.visibility[wording][audience]
}
