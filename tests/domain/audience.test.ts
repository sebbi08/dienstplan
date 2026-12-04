import { describe, expect, it } from 'vitest'
import {
  AUDIENCE_KEYS, EVERYONE, audienceFromVisibility, audienceKeyOf, audienceLabel, canonicalAudience, contactAudienceViewer,
  intersectAudiences, lockedAudienceKeys, losesAudience, mayChangeAudience, mayGiveAudience, parseAudience, seesAudience, storedAudience,
} from '../../shared/domain/audience'
import type { Role } from '../../shared/types/api'

const ROLES: Role[] = ['provider', 'admin', 'group_lead', 'observer', 'terminal']

describe('audience: canonical form', () => {
  it('keeps the known keys once, in catalog order', () => {
    expect(canonicalAudience(['tablet', 'admin', 'tablet', 'nobody', 'staff'])).toEqual(['admin', 'staff', 'tablet'])
    expect(canonicalAudience([])).toEqual([])
    expect(EVERYONE).toEqual([...AUDIENCE_KEYS])
  })

  it('stores a comma list and reads it back', () => {
    expect(storedAudience(['tablet', 'admin'])).toBe('admin,tablet')
    expect(storedAudience([])).toBe('')
    expect(storedAudience(EVERYONE)).toBe('admin,group_lead,staff,tablet')
    expect(parseAudience('admin,tablet')).toEqual(['admin', 'tablet'])
    expect(parseAudience('')).toEqual([])
    expect(parseAudience(' tablet , admin,bogus')).toEqual(['admin', 'tablet'])
  })

  it('intersects category and item (none given: everyone)', () => {
    expect(intersectAudiences()).toEqual(EVERYONE)
    expect(intersectAudiences(EVERYONE, ['admin', 'tablet'])).toEqual(['admin', 'tablet'])
    expect(intersectAudiences(['admin', 'staff'], ['admin', 'tablet'], EVERYONE)).toEqual(['admin'])
    expect(intersectAudiences(['staff'], ['tablet'])).toEqual([])
  })
})

describe('audience: the old three levels', () => {
  it('maps all / managers / provider exactly', () => {
    expect(audienceFromVisibility('all')).toEqual(EVERYONE)
    expect(audienceFromVisibility('managers')).toEqual(['admin'])
    expect(audienceFromVisibility('provider')).toEqual([])
  })

  it('every role sees after the mapping what it saw before', () => {
    // Before: the Träger everything, the Leitung all but the Träger's, everyone else only „all“.
    const before: Record<Role, string[]> = {
      provider: ['all', 'managers', 'provider'], admin: ['all', 'managers'], group_lead: ['all'], observer: ['all'], terminal: ['all'],
    }
    for (const role of ROLES) {
      for (const level of ['all', 'managers', 'provider'] as const) {
        expect(seesAudience(role, audienceFromVisibility(level)), `${role} ${level}`).toBe(before[role].includes(level))
      }
    }
  })
})

describe('audience: who sees it', () => {
  it('maps the roles to their checkbox (the Träger: always)', () => {
    expect(audienceKeyOf('provider')).toBeNull()
    expect(audienceKeyOf('admin')).toBe('admin')
    expect(audienceKeyOf('group_lead')).toBe('group_lead')
    expect(audienceKeyOf('observer')).toBe('staff')
    expect(audienceKeyOf('terminal')).toBe('tablet')
  })

  it('checks a role, a key or several keys against the audience', () => {
    expect(seesAudience('provider', [])).toBe(true)
    expect(seesAudience('admin', [])).toBe(false)
    expect(seesAudience('terminal', ['admin', 'tablet'])).toBe(true)
    expect(seesAudience('observer', ['admin', 'tablet'])).toBe(false)
    expect(seesAudience('group_lead', ['group_lead'])).toBe(true)
    expect(seesAudience('staff', ['staff'])).toBe(true)
    expect(seesAudience(['group_lead', 'admin'], ['admin'])).toBe(true)
    expect(seesAudience([], EVERYONE)).toBe(false)
  })

  it('contacts: whoever maintains the address book counts as Leitung, a Leitung who does not as Mitarbeitende', () => {
    expect(contactAudienceViewer('provider', true)).toBe('provider')
    expect(contactAudienceViewer('admin', true)).toEqual(['admin'])
    expect(contactAudienceViewer('group_lead', true)).toEqual(['admin', 'group_lead'])
    expect(contactAudienceViewer('observer', false)).toEqual(['staff'])
    expect(contactAudienceViewer('admin', false)).toEqual(['staff'])
    expect(contactAudienceViewer('terminal', false)).toEqual(['tablet'])
    // Exactly today's levels: a maintainer sees „all“ and „managers“, everyone else only „all“.
    for (const role of ROLES) {
      for (const manages of [true, false]) {
        if (role === 'provider' && !manages) continue
        const viewer = contactAudienceViewer(role, manages)
        const level = role === 'provider' ? 2 : manages ? 1 : 0
        expect(seesAudience(viewer, audienceFromVisibility('all'))).toBe(true)
        expect(seesAudience(viewer, audienceFromVisibility('managers')), `${role} ${manages}`).toBe(level >= 1)
        expect(seesAudience(viewer, audienceFromVisibility('provider'))).toBe(level >= 2)
      }
    }
  })
})

describe('audience: who may give it', () => {
  it('only the Träger may leave out the Leitung', () => {
    expect(mayGiveAudience('provider', [])).toBe(true)
    expect(mayGiveAudience('provider', ['tablet'])).toBe(true)
    expect(mayGiveAudience('admin', ['tablet'])).toBe(false)
    expect(mayGiveAudience('admin', ['admin', 'tablet'])).toBe(true)
    expect(mayGiveAudience('admin', ['admin'])).toBe(true)
  })

  it('nobody but the Träger gives an audience they would not see themselves', () => {
    expect(mayGiveAudience('group_lead', ['admin'])).toBe(false)
    expect(mayGiveAudience('group_lead', ['admin', 'group_lead'])).toBe(true)
    expect(mayGiveAudience(['admin', 'group_lead'], ['admin'])).toBe(true)
  })

  it('keeps an unchanged audience for any editor; a change follows the rules', () => {
    // The Träger's note for Gruppenleitung only: the Gruppenleitung may save it unchanged (a typo fix) …
    expect(mayChangeAudience('group_lead', ['group_lead'], ['group_lead'])).toBe(true)
    // … but not change it without „Leitung“, nor untick her own box.
    expect(mayChangeAudience('group_lead', ['group_lead'], ['group_lead', 'staff'])).toBe(false)
    expect(mayChangeAudience('group_lead', ['admin', 'group_lead'], ['admin'])).toBe(false)
    expect(mayChangeAudience('group_lead', ['admin', 'group_lead'], ['admin', 'group_lead', 'tablet'])).toBe(true)
    // A new item (no stored audience) follows the rules.
    expect(mayChangeAudience('admin', null, ['tablet'])).toBe(false)
    expect(mayChangeAudience('provider', ['admin'], [])).toBe(true)
  })

  it('locks the Leitung (and the own checkbox) for everyone but the Träger', () => {
    expect(lockedAudienceKeys('provider')).toEqual([])
    expect(lockedAudienceKeys('admin')).toEqual(['admin'])
    expect(lockedAudienceKeys('group_lead')).toEqual(['admin', 'group_lead'])
    expect(lockedAudienceKeys(['admin', 'group_lead'])).toEqual(['admin'])
  })
})

describe('audience: display and changes', () => {
  it('names the audience compactly', () => {
    expect(audienceLabel(EVERYONE)).toBe('alle')
    expect(audienceLabel([])).toBe('nur Träger')
    expect(audienceLabel(['tablet', 'admin'])).toBe('Leitung · Tablet')
    expect(audienceLabel(['group_lead'])).toBe('Gruppenleitung')
  })

  it('tells which checkboxes a change takes away', () => {
    expect(losesAudience(EVERYONE, ['admin'])).toEqual(['group_lead', 'staff', 'tablet'])
    expect(losesAudience(['admin'], EVERYONE)).toEqual([])
    expect(losesAudience(['admin', 'tablet'], [])).toEqual(['admin', 'tablet'])
  })
})
