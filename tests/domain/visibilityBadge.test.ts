import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RESTRICTED_TINT, visibilityLabel } from '../../app/utils/visibility'
import { audienceOf } from '../../shared/domain/visibility'
import { badgesIn } from '../helpers/visibilityBadges'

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
    expect((['provider', 'leaders', 'permission'] as const).map(audience => [
      visibilityLabel(audience), visibilityLabel(audience, 'withSelf'), visibilityLabel(audience, 'own'),
    ])).toEqual([
      ['Nur Träger', 'Nur Träger und die Person selbst', 'Nur du und der Träger'],
      ['Nur Leitung und Träger', 'Nur Leitung, Träger und die Person selbst', 'Nur du, Leitung und Träger'],
      ['Nur mit Berechtigung', 'Nur die Person selbst und wer die Berechtigung hat', 'Nur du und wer die Berechtigung hat'],
    ])
  })

  it('never leaves the colour without the badge, nor either on paper', () => {
    const tinted = vueFiles.filter(path => source(path).includes(':class="RESTRICTED_TINT"'))
    expect(tinted.length).toBeGreaterThan(10)
    for (const path of tinted) expect(source(path), path).toContain('<VisibilityBadge')
    expect(RESTRICTED_TINT).toContain('print:bg-transparent print:ring-0')
    expect(source('components/VisibilityBadge.vue')).toContain('print:hidden')
    expect(source('components/time/MarksSummary.vue')).toContain('<VisibilityBadge v-if="!print"')
    for (const path of vueFiles.filter(path => path.includes('/print/'))) expect(source(path), path).not.toMatch(/VisibilityBadge|RESTRICTED_TINT/)
  })

  /**
   * Every badge of the app: the rights that open the data at it (all of them, also through another page) and whether the
   * person concerned sees it. A new or changed badge belongs in here after checking the server.
   */
  const BADGES: Record<string, string[]> = {
    'components/LeaveEntryDialog.vue': ['employees.sickness +self'],
    'components/accidents/AccidentList.vue': ['accidents.manage +self +own'],
    'components/children/ChildBankSection.vue': ['children.bank'],
    'components/children/ChildContactsSection.vue': ['children.manage', 'children.manage'],
    'components/children/ChildFamilySection.vue': ['children.manage'],
    'components/children/ChildMasterForm.vue': ['children.manage', 'children.manage'],
    'components/children/ChildMeetingsSection.vue': ['children.manage', 'children.manage'],
    'components/closures/EarlyClosuresSection.vue': ['closures.manage', 'closures.manage'],
    'components/employees/AccidentsSection.vue': ['accidents.manage +self'],
    'components/employees/BemSection.vue': ['employees.sickness'],
    // The Kinderkrankentage and the Elternzeit name the children too.
    'components/employees/ChildrenSection.vue': ['employees.personal employees.sickness employees.contractView'],
    // An own Unfallanzeige is prefilled with some of it (tests/services/accidents.test.ts).
    'components/employees/ContractSection.vue': ['employees.contractView accidents.manage +self'],
    'components/employees/PayrollSection.vue': ['employees.payroll accidents.manage +self'],
    'pages/admin/employees/[id].vue': ['employees.personal accidents.manage +self', 'employees.sensitive', 'employees.sickness +self'],
    'components/employees/EmergencyContactsSection.vue': ['employees.view +self +own', 'employees.view +self +own'],
    'components/employees/LongAbsenceSection.vue': ['employees.sickness plan.edit +self', 'employees.sickness plan.edit +self'],
    'components/employees/MaternitySection.vue': ['employees.sickness +self', 'employees.sickness +self'],
    'components/employees/SickDaysSection.vue': ['employees.sickness +self'],
    'components/plan/PlanCodeDetailsModal.vue': ['employees.sickness +self'],
    // The person reads it only on the printed Stundenzettel.
    'components/sick/SickLeaveModal.vue': ['employees.sickness'],
    'components/time/MarksSummary.vue': ['time.manage'],
    'components/visits/ApplicantList.vue': ['visits.applicants.view'],
    'components/visits/InfoList.vue': ['visits.manage'],
    'pages/admin/employees/accidents.vue': ['accidents.manage +self'],
    'pages/admin/employees/applicants/[id].vue': ['visits.applicants.view'],
    'pages/admin/employees/sick-days.vue': ['employees.sickness +self'],
    'pages/children/info-visits/[id].vue': ['visits.manage'],
  }

  it('stands for exactly these rights at each place', () => {
    const found = Object.fromEntries(vueFiles.map(path => [path, badgesIn(source(path)).map(badge => [
      ...badge.rights, ...(badge.self ? ['+self'] : []), ...(badge.own ? ['+own'] : []),
    ].join(' '))] as const).filter(([, badges]) => badges.length > 0))
    expect(found).toEqual(BADGES)
    // The list of accidents passes „own“ on: „Meine Unfälle“ sets it.
    expect(source('pages/my/accidents.vue')).toMatch(/<AccidentsAccidentList[^>]*\sown\s/)
  })

  it('is asked again after the rights of a person or their account were saved', () => {
    for (const path of ['components/users/RightsExceptions.vue', 'components/employees/AccessSection.vue']) {
      expect(source(path), path).toContain('useVisibilityRefresh()')
      expect(source(path), path).toContain('refreshVisibility()')
    }
  })
})
