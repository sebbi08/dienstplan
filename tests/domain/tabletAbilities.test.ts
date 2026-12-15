import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  TABLET_ABILITIES, TABLET_UNLOCK_ROUTES, tabletCoverageProblems, type TabletAbilityPart,
} from '../../shared/domain/tabletAbilities'

/**
 * The read-only box „Kita-Tablet“ on the rights page. Who reaches which route comes from
 * tests/fixtures/route-access-before.json (kept current by scripts/route-access-snapshot.mjs --check): `terminal` = the
 * tablet as such, `tablet:<person>` = unlocked by that person. Every such route is named exactly once, under the part
 * that matches how the tablet reaches it.
 */
const access = JSON.parse(readFileSync(new URL('../fixtures/route-access-before.json', import.meta.url), 'utf8')) as Record<string, string[]>
const abilities = TABLET_ABILITIES.flatMap(part => part.abilities)
const part = (id: string) => TABLET_ABILITIES.find(item => item.id === id)!
const routesOf = (id: string) => part(id).abilities.flatMap(entry => entry.routes)
const none = { uncovered: [], duplicated: [], wrongPart: [], unknown: [] }

describe('the tablet abilities („Kita-Tablet“)', () => {
  it('come in three parts: without unlocking, after unlocking with the own PIN, never', () => {
    expect(TABLET_ABILITIES.map(item => [item.id, item.title])).toEqual([
      ['withoutUnlock', 'Ohne Aufschließen'], ['afterUnlock', 'Nach Aufschließen mit der eigenen PIN'], ['never', 'Nie am Tablet'],
    ])
    for (const entry of abilities) expect(entry.title.length * entry.detail.length, entry.id).toBeGreaterThan(0)
    expect(new Set(abilities.map(entry => entry.id)).size).toBe(abilities.length)
    for (const entry of part('never').abilities) expect(entry.routes, entry.id).toEqual([])
  })

  it('name every route the tablet reaches exactly once (method and path, no folders), each under the right part', () => {
    expect(Object.keys(access).filter(route => access[route]!.some(actor => actor === 'terminal' || actor.startsWith('tablet:'))).length)
      .toBeGreaterThan(100)
    for (const route of abilities.flatMap(entry => entry.routes)) expect(route, route).toMatch(/\.(get|post|put|delete)\.ts$/)
    expect(tabletCoverageProblems(access)).toEqual(none)
  })

  it('catch a new tablet route in a known folder, a route under the wrong part, and a route that is gone (injected)', () => {
    const changed: Record<string, string[]> = {
      ...access,
      // New routes the tablet would reach without an unlock, in folders the list already knows.
      'knowledge/index.post.ts': ['terminal'],
      'team-meetings/[id].delete.ts': ['terminal'],
      'print-templates/index.post.ts': ['terminal'],
      // A new route reached only unlocked, in a known folder.
      'attendance/new.get.ts': ['tablet:admin'],
      // A child route that would suddenly work without an unlock: listed under „Nach Aufschließen“, so wrong part.
      'children/index.get.ts': ['terminal'],
      // A route listed under „Ohne Aufschließen“ that would need the unlock.
      'notes/index.get.ts': ['admin', 'tablet:admin'],
      // An unlock route that lost its tablet-as-such access.
      'terminal/children/status.get.ts': ['tablet:admin'],
      // A route outside every folder.
      'cash/new.get.ts': ['terminal'],
    }
    delete changed['contacts/index.get.ts']
    const problems = tabletCoverageProblems(changed)
    expect(problems.uncovered.sort()).toEqual(['attendance/new.get.ts', 'cash/new.get.ts', 'knowledge/index.post.ts',
      'print-templates/index.post.ts', 'team-meetings/[id].delete.ts'])
    expect(problems.wrongPart.sort()).toEqual(['children/index.get.ts', 'notes/index.get.ts', 'terminal/children/status.get.ts'])
    expect(problems.unknown).toEqual(['contacts/index.get.ts'])
    expect(problems.duplicated).toEqual([])
    // The same route in two entries.
    const twice: TabletAbilityPart[] = TABLET_ABILITIES.map(item => item.id !== 'afterUnlock' ? item : {
      ...item, abilities: [...item.abilities, { id: 'extra', title: 'x', detail: 'x', routes: ['children/index.get.ts'] }],
    })
    expect(tabletCoverageProblems(access, twice).duplicated).toEqual(['children/index.get.ts'])
  })

  it('file the unlock\'s own routes and plan editing under „Nach Aufschließen“, notes read-only without', () => {
    for (const route of TABLET_UNLOCK_ROUTES) expect(routesOf('afterUnlock'), route).toContain(route)
    expect(routesOf('withoutUnlock')).toContain('notes/index.get.ts')
    expect(routesOf('withoutUnlock')).not.toContain('notes/index.post.ts')
    expect(access['notes/index.post.ts']).not.toContain('terminal')
    expect(routesOf('afterUnlock')).toContain('terminal/plan-edit.post.ts')
  })

  it('file „Notfallkontakte Team“ with name and PIN under „Ohne Aufschließen“, the bar\'s button under „Nach Aufschließen“', () => {
    const tile = part('withoutUnlock').abilities.find(entry => entry.id === 'staffEmergency')!
    expect(tile.routes).toEqual(['terminal/staff-emergency-contacts.post.ts'])
    expect(tile.detail).toContain('Mit Name und eigener PIN, ohne Aufschließen')
    expect(tile.detail).toContain('2 Minuten')
    expect(access['terminal/staff-emergency-contacts.post.ts']).toEqual(['terminal'])
    expect(routesOf('afterUnlock')).toContain('terminal/staff-emergency-contacts.get.ts')
  })

  it('say that „Dienstplan bearbeiten“ shows what the person\'s own account sees, also hours and (with the right) sick reasons', () => {
    const planEdit = part('afterUnlock').abilities.find(entry => entry.id === 'planEdit')!
    expect(planEdit.detail).toContain('Stunden')
    expect(planEdit.detail).toContain('Krankheitstage')
    expect(planEdit.detail).toContain('wie im Büro')
    // „Nie“ is limited accordingly: the never part and its hours and absence entries name the exception.
    expect(part('never').hint).toContain('„Dienstplan bearbeiten“')
    for (const id of ['hours', 'health']) expect(part('never').abilities.find(entry => entry.id === id)!.detail, id).toContain('„Dienstplan bearbeiten“')
    expect(part('never').hint).not.toContain('Auch nicht nach dem Aufschließen')
  })

  it('list the office-only child pages (printout, „Bezugserzieher“) under „Nie“: their guard refuses the tablet', () => {
    for (const route of ['children/[id]/print.get.ts', 'children/key-educators.get.ts']) {
      expect(access[route], route).toContain('admin')
      expect(access[route]!.some(actor => actor === 'terminal' || actor.startsWith('tablet:')), route).toBe(false)
      expect(abilities.some(entry => entry.routes.includes(route)), route).toBe(false)
    }
    const never = part('never').abilities.find(entry => entry.id === 'officeChildren')!
    expect(never.title).toContain('Kinderakte drucken')
    expect(never.title).toContain('Bezugserzieher')
    // The Bögen are printed at the unlocked tablet (approved 2026-12-15): named there, not under „Nie“.
    expect(part('afterUnlock').abilities.find(entry => entry.id === 'children')!.detail).toContain('Bögen drucken')
    expect(never.detail).toContain('Bögen druckt die Person nach dem Aufschließen')
  })

  it('are what the rights page shows in its box „Kita-Tablet“ (one source, nothing typed into the page)', () => {
    const page = readFileSync(new URL('../../app/pages/admin/users/rights.vue', import.meta.url), 'utf8')
    const box = readFileSync(new URL('../../app/components/users/TabletAbilities.vue', import.meta.url), 'utf8')
    expect(page).toContain('<UsersTabletAbilities />')
    expect(box).toContain("import { TABLET_ABILITIES } from '#shared/domain/tabletAbilities'")
    expect(box).toContain('{{ entry.title }}')
    expect(box).toContain('{{ entry.detail }}')
  })
})
