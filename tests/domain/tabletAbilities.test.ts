import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TABLET_ABILITIES, TABLET_INFRASTRUCTURE_ROUTES, routeMatches } from '../../shared/domain/tabletAbilities'

/**
 * The read-only box „Kita-Tablet“ on the rights page: every API route the tablet reaches – alone (`terminal`) or unlocked
 * by a person (`tablet:…`), as tests/fixtures/route-access-before.json records the guards (kept current by
 * scripts/route-access-snapshot.mjs --check) – is covered by an entry, and no entry names a route that does not exist.
 */
const access = JSON.parse(readFileSync(new URL('../fixtures/route-access-before.json', import.meta.url), 'utf8')) as Record<string, string[]>
const allRoutes = Object.keys(access)
const tabletRoutes = allRoutes.filter(route => access[route]!.some(actor => actor === 'terminal' || actor.startsWith('tablet:')))
const abilities = TABLET_ABILITIES.flatMap(part => part.abilities)
const patterns = [...abilities.flatMap(entry => entry.routes), ...TABLET_INFRASTRUCTURE_ROUTES]

describe('the tablet abilities („Kita-Tablet“)', () => {
  it('come in three parts: without unlocking, after unlocking with the own PIN, never', () => {
    expect(TABLET_ABILITIES.map(part => [part.id, part.title])).toEqual([
      ['withoutUnlock', 'Ohne Aufschließen'], ['afterUnlock', 'Nach Aufschließen mit der eigenen PIN'], ['never', 'Nie am Tablet'],
    ])
    for (const entry of abilities) expect(entry.title.length * entry.detail.length, entry.id).toBeGreaterThan(0)
    expect(new Set(abilities.map(entry => entry.id)).size).toBe(abilities.length)
  })

  it('cover every route the tablet reaches, alone or unlocked', () => {
    expect(tabletRoutes.length).toBeGreaterThan(100)
    const uncovered = tabletRoutes.filter(route => !patterns.some(pattern => routeMatches(pattern, route)))
    expect(uncovered).toEqual([])
  })

  it('name only routes the tablet reaches, and no route a „never“ entry would contradict', () => {
    for (const pattern of patterns) {
      expect(tabletRoutes.some(route => routeMatches(pattern, route)), pattern).toBe(true)
    }
    for (const entry of TABLET_ABILITIES.find(part => part.id === 'never')!.abilities) expect(entry.routes, entry.id).toEqual([])
  })

  it('are what the rights page shows in its box „Kita-Tablet“ (one source, nothing typed into the page)', () => {
    const page = readFileSync(new URL('../../app/pages/admin/users/rights.vue', import.meta.url), 'utf8')
    const box = readFileSync(new URL('../../app/components/users/TabletAbilities.vue', import.meta.url), 'utf8')
    expect(page).toContain('<UsersTabletAbilities />')
    expect(box).toContain("import { TABLET_ABILITIES } from '#shared/domain/tabletAbilities'")
    expect(box).toContain('v-for="part in parts"')
    expect(box).toContain('v-for="entry in part.abilities"')
  })

  it('keep the notes read-only at the tablet and plan editing behind the unlock', () => {
    const part = (id: string) => TABLET_ABILITIES.find(item => item.id === id)!.abilities.flatMap(entry => entry.routes)
    expect(part('withoutUnlock')).toContain('notes/index.get.ts')
    expect(part('withoutUnlock').some(pattern => routeMatches(pattern, 'notes/index.post.ts'))).toBe(false)
    expect(part('afterUnlock')).toContain('terminal/plan-edit.post.ts')
    expect(access['notes/index.post.ts']).not.toContain('terminal')
  })
})
