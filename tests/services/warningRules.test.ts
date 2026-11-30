import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { coverageRules, employees, groups, users, warningRules } from '../../server/db/schema'
import { getMonthPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { createWarningRule, deleteWarningRule, listWarningRules, loadWarningRules } from '../../server/services/warningRules'
import type { WarningRuleInput } from '../../shared/types/api'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addUser, createTestDb, errorCode } from '../helpers/fixtures'

const at = new Date('2026-10-23T08:00:00.000Z')
const EMPTY = { employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null, from: null, to: null, until: null }
const person = (employeeId: number, extra: Partial<WarningRuleInput> = {}): WarningRuleInput => ({ ...EMPTY, kind: 'missing_entry', employeeId, ...extra })

describe('rules „Immer ausblenden…“', () => {
  let db: Db
  let leitung: SessionUser
  let anna: number
  let ben: number
  let krippe: number
  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    ben = addEmployee(db, 'Ben')
    leitung = addUser(db, 'leitung', 'admin', anna)
    krippe = addFacility(db, 'Krippe')
  })

  it('stores a rule per facility with who made it when, with the names it shows', () => {
    const { id } = createWarningRule(db, 1, leitung, person(ben, { weekday: 0, until: '2026-12-31' }), at)
    expect(listWarningRules(db, 1)).toEqual([{
      ...EMPTY, id, kind: 'missing_entry', employeeId: ben, weekday: 0, until: '2026-12-31', employeeName: 'Ben', groupName: null,
      coverageLabel: null, createdByName: 'Anna', createdAt: at.toISOString(),
    }])
    expect(listWarningRules(db, krippe)).toEqual([])
  })

  it('names the group and the Pflichtdienst of a group or coverage rule', () => {
    const bears = addGroup(db, 1, 'Bären')
    const ruleId = db.insert(coverageRules).values({ facilityId: 1, label: 'Frühdienst', start: 420, groupId: bears }).returning().get().id
    createWarningRule(db, 1, leitung, { ...EMPTY, kind: 'coverage', coverageRuleId: ruleId, weekday: 0 }, at)
    createWarningRule(db, 1, leitung, { ...EMPTY, kind: 'staffing', groupId: bears, variant: 'f', from: 420, to: 480, weekday: 1 }, at)
    createWarningRule(db, 1, leitung, { ...EMPTY, kind: 'edge', variant: 'closing', weekday: 4 }, at)
    expect(listWarningRules(db, 1).map(rule => [rule.kind, rule.groupName, rule.coverageLabel])).toEqual([
      ['coverage', 'Bären', 'Frühdienst'], ['staffing', 'Bären', null], ['edge', null, null],
    ])
  })

  it('takes the same scope again as a new end, not as a second rule', () => {
    const first = createWarningRule(db, 1, leitung, person(ben, { until: '2026-10-31' }), at)
    const again = createWarningRule(db, 1, leitung, person(ben), new Date('2026-11-02T08:00:00.000Z'))
    expect(again.id).toBe(first.id)
    expect(listWarningRules(db, 1).map(rule => [rule.until, rule.createdAt])).toEqual([[null, '2026-11-02T08:00:00.000Z']])
    // Only on Mondays is another rule.
    createWarningRule(db, 1, leitung, person(ben, { weekday: 0 }), at)
    expect(listWarningRules(db, 1)).toHaveLength(2)
  })

  it('refuses the legal hints (ArbZG, Mutterschutz, Jugendarbeitsschutz, Kinderkrankentage)', () => {
    for (const kind of ['max_hours', 'short_rest', 'long_stretch', 'break_rule', 'maternity', 'work_limit', 'youth', 'youth_birthday', 'child_sick_days']) {
      expect(errorCode(() => createWarningRule(db, 1, leitung, person(ben, { kind } as Partial<WarningRuleInput>), at)), kind).toBe('warning_rule_legal')
    }
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('refuses other kinds, a scope its kind does not have, and what belongs to another facility', () => {
    const invalid = (input: Partial<WarningRuleInput>, facilityId = 1) =>
      errorCode(() => createWarningRule(db, facilityId, leitung, { ...person(ben), ...input } as WarningRuleInput, at))
    expect(invalid({ kind: 'long_absence_duty' } as Partial<WarningRuleInput>)).toBe('invalid_warning_rule')
    expect(invalid({ kind: 'made_up' } as Partial<WarningRuleInput>)).toBe('invalid_warning_rule')
    expect(invalid({ employeeId: null })).toBe('invalid_warning_rule')
    expect(invalid({ kind: 'coverage', employeeId: null, coverageRuleId: 1 })).toBe('invalid_warning_rule')
    expect(invalid({ until: '2026-02-30' })).toBe('invalid_warning_rule')
    // Ben works in facility 1, not in the Krippe; the Krippe's group and Pflichtdienst are not facility 1's.
    expect(invalid({}, krippe)).toBe('invalid_warning_rule')
    const krippeGroup = addGroup(db, krippe, 'Füchse')
    expect(invalid({ kind: 'staffing', employeeId: null, groupId: krippeGroup, variant: 'a', from: 420, to: 480, weekday: 0 })).toBe('invalid_warning_rule')
    const krippeRule = db.select().from(coverageRules).where(eq(coverageRules.facilityId, krippe)).get()!.id
    expect(invalid({ kind: 'coverage', employeeId: null, coverageRuleId: krippeRule, weekday: 0 })).toBe('invalid_warning_rule')
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('deletes a rule of the own facility only', () => {
    const { id } = createWarningRule(db, 1, leitung, person(ben), at)
    expect(errorCode(() => deleteWarningRule(db, krippe, id))).toBe('warning_rule_not_found')
    deleteWarningRule(db, 1, id)
    expect(listWarningRules(db, 1)).toEqual([])
    expect(errorCode(() => deleteWarningRule(db, 1, id))).toBe('warning_rule_not_found')
  })

  it('goes with the person, the group and the Pflichtdienst it names; the creator\'s account only loses the link', () => {
    const bears = addGroup(db, 1, 'Bären')
    const ruleId = db.insert(coverageRules).values({ facilityId: 1, label: 'Spätdienst', start: 900 }).returning().get().id
    const other = addUser(db, 'leitung2', 'admin')
    createWarningRule(db, 1, leitung, person(ben), at)
    createWarningRule(db, 1, leitung, { ...EMPTY, kind: 'staffing', groupId: bears, variant: 'a', from: 420, to: 480, weekday: 0 }, at)
    createWarningRule(db, 1, other, { ...EMPTY, kind: 'coverage', coverageRuleId: ruleId, weekday: 2 }, at)
    createWarningRule(db, 1, leitung, person(anna), at)
    db.delete(employees).where(eq(employees.id, ben)).run()
    db.delete(groups).where(eq(groups.id, bears)).run()
    db.delete(coverageRules).where(eq(coverageRules.id, ruleId)).run()
    expect(listWarningRules(db, 1).map(rule => [rule.kind, rule.employeeId])).toEqual([['missing_entry', anna]])
    createWarningRule(db, 1, other, person(anna, { weekday: 3 }), at)
    db.delete(users).where(eq(users.id, other.id)).run()
    expect(db.select({ by: warningRules.createdBy, name: warningRules.createdByName }).from(warningRules).all())
      .toEqual([{ by: leitung.id, name: 'Anna' }, { by: null, name: 'leitung2' }])
  })

  it('gives the plan of Leitung and Träger the rules still in force in the month; staff never', () => {
    createWarningRule(db, 1, leitung, person(ben, { until: '2026-09-30' }), at)
    createWarningRule(db, 1, leitung, person(ben, { weekday: 0, until: '2026-10-01' }), at)
    createWarningRule(db, 1, leitung, person(anna), at)
    expect(loadWarningRules(db, 1, '2026-10-01').map(rule => [rule.employeeId, rule.until])).toEqual([[ben, '2026-10-01'], [anna, null]])
    const plan = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23')
    expect(plan.admin!.warningRules).toHaveLength(2)
    const traeger = addUser(db, 'traeger', 'provider')
    expect(getMonthPlan(db, traeger, 1, 2026, 10, '2026-10-23').admin!.warningRules).toHaveLength(2)
    releaseMonth(db, leitung, 1, 2026, 10, at)
    const staff = addUser(db, 'ben', 'observer', ben)
    expect(getMonthPlan(db, staff, 1, 2026, 10, '2026-10-23').admin).toBeNull()
  })

  it('hides the matching warnings of the plan, which still sends all of them (the grid splits them)', () => {
    // Ben has no entries in October: „Kein Eintrag“ on every working day; the rule hides the Mondays.
    createWarningRule(db, 1, leitung, person(ben, { weekday: 0 }), at)
    const admin = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23').admin!
    const bens = admin.warnings.filter(warning => warning.type === 'missing_entry' && warning.employeeId === ben)
    expect(bens.map(warning => warning.date)).toContain('2026-10-05')
    expect(admin.warningRules.map(rule => [rule.kind, rule.employeeId, rule.weekday])).toEqual([['missing_entry', ben, 0]])
  })
})
