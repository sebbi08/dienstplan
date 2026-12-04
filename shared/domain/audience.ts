import type { Role } from '../types/api'

/**
 * „Wer sieht das?“ – who sees a contact, a print template, a Bogen category, a „Wissen“ entry or a note (and their
 * categories): a set of checkboxes **Leitung**, **Gruppenleitung**, **Mitarbeitende** (on their phone or own computer)
 * and **Tablet** (the facility's shared tablet, also when a person has unlocked it). The **Träger** always sees
 * everything (shown checked and disabled). Since 0158_audience this replaced the three levels all / Leitung und Träger /
 * nur Träger (`audienceFromVisibility` is the exact mapping the migration used).
 *
 * Stored as a comma list of the keys in catalog order (`storedAudience`, '' = nur Träger): one text column per table
 * like the level before it, read with `parseAudience`. Where a category and an item (or a category and its subcategory)
 * both say who sees it, only those in every set see it (`intersectAudiences`) – like „the stricter wins“ before.
 *
 * Only the Träger may leave out the Leitung: everyone else must keep „Leitung“ (and their own checkbox) ticked, so
 * nobody takes away what they themselves maintain (`mayGiveAudience`, `lockedAudienceKeys`; the server refuses the rest
 * with 403). The rights switches (e.g. „Kontakte: ansehen“) and „Gilt für“ still apply on top: all must allow.
 */
export const AUDIENCE_KEYS = ['admin', 'group_lead', 'staff', 'tablet'] as const
export type AudienceKey = typeof AUDIENCE_KEYS[number]
/** Who sees something: the checked keys (canonical: each once, in catalog order). */
export type AudienceSet = readonly AudienceKey[]

/** The checkboxes' labels. */
export const AUDIENCE_LABELS: Record<AudienceKey, string> = {
  admin: 'Leitung', group_lead: 'Gruppenleitung', staff: 'Mitarbeitende', tablet: 'Tablet',
}

/** Every checkbox ticked: everyone sees it (the default of new categories and items). */
export const EVERYONE: readonly AudienceKey[] = Object.freeze([...AUDIENCE_KEYS])

const isKey = (value: string): value is AudienceKey => (AUDIENCE_KEYS as readonly string[]).includes(value)

/** The known keys among `keys`, each once, in catalog order. */
export function canonicalAudience(keys: Iterable<string>): AudienceKey[] {
  const given = new Set([...keys].map(key => key.trim()))
  return AUDIENCE_KEYS.filter(key => given.has(key))
}

/** The audience as it is stored: the canonical comma list ('' = only the Träger). */
export const storedAudience = (keys: Iterable<string>): string => canonicalAudience(keys).join(',')

/** The stored comma list read back (unknown words are ignored). */
export const parseAudience = (stored: string | null | undefined): AudienceKey[] =>
  canonicalAudience((stored ?? '').split(','))

/** Those in every one of the sets (no set: everyone). */
export function intersectAudiences(...sets: AudienceSet[]): AudienceKey[] {
  return AUDIENCE_KEYS.filter(key => sets.every(set => set.includes(key)))
}

/** The old three levels (until 0158_audience), mapped exactly: all → everyone, Leitung und Träger → Leitung, nur Träger → none. */
export function audienceFromVisibility(visibility: 'all' | 'managers' | 'provider'): AudienceKey[] {
  if (visibility === 'all') return [...EVERYONE]
  return visibility === 'managers' ? ['admin'] : []
}

/**
 * Who looks: a role (the Träger sees everything), a single checkbox, or several (whoever maintains the address book
 * counts as Leitung there as well, see `contactAudienceViewer`).
 */
export type AudienceViewer = Role | AudienceKey | readonly AudienceKey[]

/** The checkbox of a role: Leitung, Gruppenleitung, Mitarbeitende (observer), Tablet (terminal); the Träger none (sees all). */
export function audienceKeyOf(role: Role): AudienceKey | null {
  switch (role) {
    case 'provider': return null
    case 'admin': return 'admin'
    case 'group_lead': return 'group_lead'
    case 'observer': return 'staff'
    case 'terminal': return 'tablet'
  }
}

/** The viewer's checkboxes, or 'all' for the Träger. */
function viewerKeys(viewer: AudienceViewer): readonly AudienceKey[] | 'all' {
  if (typeof viewer !== 'string') return viewer
  if (isKey(viewer)) return [viewer]
  const key = audienceKeyOf(viewer)
  return key === null ? 'all' : [key]
}

/** Whether the viewer sees something meant for `audience`. */
export function seesAudience(viewer: AudienceViewer, audience: AudienceSet): boolean {
  const keys = viewerKeys(viewer)
  return keys === 'all' || keys.some(key => audience.includes(key))
}

/**
 * Who reads the address book: the Träger everything; whoever maintains it (contacts.manage) as Leitung (and their own
 * role); everyone else by their role – a Leitung without contacts.manage as Mitarbeitende, since „Leitung“ there has
 * always meant whoever maintains the contacts. So every viewer sees exactly what the old levels showed them.
 */
export function contactAudienceViewer(role: Role, manages: boolean): AudienceViewer {
  const key = audienceKeyOf(role)
  if (key === null) return 'provider'
  if (manages) return canonicalAudience(['admin', key])
  return [key === 'admin' ? 'staff' : key]
}

/**
 * Whether the viewer may give something this audience: the Träger any; everyone else only one that keeps the Leitung
 * and that they still see themselves.
 */
export function mayGiveAudience(viewer: AudienceViewer, audience: AudienceSet): boolean {
  if (viewerKeys(viewer) === 'all') return true
  return audience.includes('admin') && seesAudience(viewer, audience)
}

/**
 * Whether the viewer may save `after` for an item that has `before` (null: a new item): an unchanged audience always
 * (a Gruppenleitung fixing a typo in the Träger's note without „Leitung“ neither adds „Leitung“ nor is refused); a
 * changed or new one only as `mayGiveAudience` allows.
 */
export function mayChangeAudience(viewer: AudienceViewer, before: AudienceSet | null, after: AudienceSet): boolean {
  return (before !== null && storedAudience(before) === storedAudience(after)) || mayGiveAudience(viewer, after)
}

/** The checkboxes the viewer cannot untick (shown checked and disabled): none for the Träger, else the Leitung and their own. */
export function lockedAudienceKeys(viewer: AudienceViewer): AudienceKey[] {
  const keys = viewerKeys(viewer)
  if (keys === 'all') return []
  return keys.includes('admin') ? ['admin'] : canonicalAudience(['admin', ...keys])
}

/** The audience in short, for lists: „alle“, „nur Träger“ or the checked labels („Leitung · Tablet“). */
export function audienceLabel(audience: AudienceSet): string {
  const keys = canonicalAudience(audience)
  if (keys.length === AUDIENCE_KEYS.length) return 'alle'
  if (keys.length === 0) return 'nur Träger'
  return keys.map(key => AUDIENCE_LABELS[key]).join(' · ')
}

/** The note at something not everyone sees (its label, e.g. „Leitung · Tablet“ or „nur Träger“); '' when everyone does. */
export const audienceBadge = (audience: AudienceSet): string =>
  (canonicalAudience(audience).length === AUDIENCE_KEYS.length ? '' : audienceLabel(audience))

/** The checkboxes `before` had and `after` lacks (who would no longer see it). */
export const losesAudience = (before: AudienceSet, after: AudienceSet): AudienceKey[] =>
  AUDIENCE_KEYS.filter(key => before.includes(key) && !after.includes(key))
