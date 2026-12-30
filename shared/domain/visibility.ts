import type { PermissionKey } from './permissions'

/**
 * Who sees data that is not for everybody, for the badge at it („Nur Leitung und Träger“, app/components/VisibilityBadge.vue).
 * The badge only tells; the server checks every request with the permissions themselves.
 */

/** The rights a badge can stand for: each is the server's check on the data the badge is at. */
export const VISIBILITY_KEYS = [
  'children.manage', 'children.bank',
  'employees.view', 'employees.personal', 'employees.sensitive', 'employees.payroll', 'employees.contractView', 'employees.sickness',
  'accidents.manage', 'time.manage', 'closures.manage', 'plan.edit',
  'visits.manage', 'visits.applicants.view',
] as const satisfies readonly PermissionKey[]
export type VisibilityKey = typeof VISIBILITY_KEYS[number]

/** 'provider': the Träger alone; 'leaders': Leitung and Träger alone. */
export type ExclusiveAudience = 'provider' | 'leaders'
/** 'permission': others have the right too, or it is not known (always true). */
export type Audience = ExclusiveAudience | 'permission'

/** Per right nobody but Leitung and Träger has in the facility, which of the two; a right someone else has is missing. */
export type VisibilityDto = Partial<Record<VisibilityKey, ExclusiveAudience>>

/** The audience of data that each of the rights opens (null = no answer: loading, failed or not a leader's to know). */
export function audienceOf(answer: VisibilityDto | null | undefined, keys: readonly VisibilityKey[]): Audience {
  const audiences = keys.map(key => answer?.[key])
  if (audiences.length === 0 || audiences.some(audience => audience === undefined)) return 'permission'
  return audiences.every(audience => audience === 'provider') ? 'provider' : 'leaders'
}
