import type { VisibilityKey } from '../../shared/domain/visibility'

export interface BadgeUse { rights: VisibilityKey[]; self: boolean; own: boolean }

/** The badges („Nur Leitung und Träger“) in the source of a component; a ChildSection carries one by its `right`. */
export function badgesIn(source: string): BadgeUse[] {
  return [...source.matchAll(/<(?:VisibilityBadge|ChildrenChildSection)\b[^>]*>/g)].flatMap(([tag]) => {
    const value = /\sright="([^"]+)"/.exec(tag)?.[1] ?? /\s:right="(\[[^"]+\])"/.exec(tag)?.[1]
    if (value === undefined) return []
    const rights = value.startsWith('[') ? [...value.matchAll(/'([^']+)'/g)].map(match => match[1]!) : [value]
    return [{ rights: rights as VisibilityKey[], self: /\sself\b/.test(tag), own: /\s:own="own"/.test(tag) }]
  })
}
