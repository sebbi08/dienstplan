import type { KeyEducatorChildrenDto, KeyEducatorsDto } from '../types/api'

/**
 * The tab „Bezugserzieher“ filtered to one group (null = „Alle Gruppen“): only the children of that group – a child
 * still to come by its promised or wished-for group, so one without a group shows under „Alle Gruppen“ only – and only
 * the Bezugserzieher who keep a child. The tab and its printout filter alike.
 */
export function keyEducatorsInGroup(overview: KeyEducatorsDto, groupId: number | null): KeyEducatorsDto {
  if (groupId === null) return overview
  const keep = <T extends KeyEducatorChildrenDto>(entry: T): T => ({
    ...entry,
    current: entry.current.filter(child => child.groupId === groupId),
    upcoming: entry.upcoming.filter(child => child.groupId === groupId),
  })
  return {
    ...overview,
    educators: overview.educators.map(keep).filter(block => block.current.length + block.upcoming.length > 0),
    without: keep(overview.without),
    gone: keep(overview.gone),
  }
}

/** The group of the printout's address (`?group=3`); anything else is „Alle Gruppen“ (null). */
export function keyEducatorGroupQuery(value: unknown): number | null {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : null
}
