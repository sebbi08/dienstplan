import { audienceFromVisibility, storedAudience, type AudienceKey } from '../../shared/domain/audience'

/** The three levels from before 0158_audience, to write the tests' cases as before (`aud`) and read them back (`level`). */
export type Level = 'all' | 'managers' | 'provider'

/** The audience the migration made of a level: all → all four, managers → Leitung, provider → none. */
export const aud = (value: Level): AudienceKey[] => audienceFromVisibility(value)

/** The level of one of those three audiences; any other audience as its stored comma list. */
export function level(audience: readonly AudienceKey[]): string {
  const stored = storedAudience(audience)
  if (stored === storedAudience(aud('all'))) return 'all'
  if (stored === 'admin') return 'managers'
  return stored === '' ? 'provider' : stored
}
