import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RESTRICTED_TINT, visibilityLabel } from '../../app/utils/visibility'
import { audienceOf } from '../../shared/domain/visibility'

const source = (path: string) => readFileSync(join(process.cwd(), 'app', path), 'utf8')
const vueFiles = readdirSync(join(process.cwd(), 'app'), { recursive: true, encoding: 'utf8' })
  .filter(path => path.endsWith('.vue')).map(path => path.replaceAll('\\', '/'))

describe('the badge at data only some see', () => {
  it('says „Nur mit Berechtigung“ while nothing is known, and once anyone else has one of the rights', () => {
    for (const unknown of [null, undefined, {}]) expect(audienceOf(unknown, ['children.manage'])).toBe('permission')
    expect(audienceOf({ 'employees.sickness': 'leaders' }, ['employees.sickness', 'plan.edit'])).toBe('permission')
    expect(audienceOf({ 'employees.sickness': 'leaders' }, [])).toBe('permission')
  })

  it('says „Nur Träger“ only when each of the rights is the Träger\'s alone', () => {
    const answer = { 'employees.payroll': 'provider', 'employees.sickness': 'leaders' } as const
    expect(audienceOf(answer, ['employees.payroll'])).toBe('provider')
    expect(audienceOf(answer, ['employees.payroll', 'employees.sickness'])).toBe('leaders')
  })

  it('names the person concerned where they see the data too', () => {
    expect((['provider', 'leaders', 'permission'] as const).map(audience => [visibilityLabel(audience), visibilityLabel(audience, true)])).toEqual([
      ['Nur Träger', 'Nur Träger und die Person selbst'],
      ['Nur Leitung und Träger', 'Nur Leitung, Träger und die Person selbst'],
      ['Nur mit Berechtigung', 'Nur mit Berechtigung und die Person selbst'],
    ])
  })

  it('never leaves the colour without the badge, nor either on paper', () => {
    const tinted = vueFiles.filter(path => source(path).includes(':class="RESTRICTED_TINT"'))
    expect(tinted.length).toBeGreaterThan(10)
    for (const path of tinted) expect(source(path), path).toContain('<VisibilityBadge')
    expect(RESTRICTED_TINT).toContain('print:bg-transparent')
    expect(source('components/VisibilityBadge.vue')).toContain('print:hidden')
    expect(source('components/time/MarksSummary.vue')).toContain('<VisibilityBadge v-if="!print"')
    for (const path of vueFiles.filter(path => path.includes('/print/'))) expect(source(path), path).not.toMatch(/VisibilityBadge|RESTRICTED_TINT/)
  })

  it('stands at the restricted parts of the Kinderakte, to read and to edit', () => {
    for (const [path, right, count] of [
      ['ChildMasterForm', 'children.manage', 2], ['ChildContactsSection', 'children.manage', 2], ['ChildMeetingsSection', 'children.manage', 2],
    ] as const) {
      expect(source(`components/children/${path}.vue`).split(`<VisibilityBadge right="${right}" />`), path).toHaveLength(count + 1)
    }
    expect(source('components/children/ChildFamilySection.vue')).toContain('right="children.manage">')
    expect(source('components/children/ChildBankSection.vue')).toContain('right="children.bank">')
  })
})
