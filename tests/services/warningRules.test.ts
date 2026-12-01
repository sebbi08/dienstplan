import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { coverageRules, employees, entries, groups, users, warningRules } from '../../server/db/schema'
import { getMonthPlan } from '../../server/services/plan'
import { releaseMonth } from '../../server/services/release'
import { deleteWarningRule, listWarningRules, saveWarningRule } from '../../server/services/warningRules'
import { applyWarningRules, ruleScopeFor, ruleToEdit } from '../../shared/domain/warningRules'
import type { Warning } from '../../shared/domain/warnings'
import type { SessionUser, WarningRuleInput } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addUser, createTestDb, errorCode } from '../helpers/fixtures'

const at = new Date('2026-10-23T08:00:00.000Z')
const later = new Date('2026-11-02T08:00:00.000Z')
const september = new Date('2026-09-01T08:00:00.000Z')
// Monday 05.10.2026 … Friday 09.10.2026: the day of the warning „Immer ausblenden…“ is pressed at, by the rule's weekday.
const WEEK = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']
const MONDAY = WEEK[0]!
const SCOPE = { id: null, employeeId: null, weekday: null, groupId: null, coverageRuleId: null, variant: null, until: null }
/** A person's rule, pressed at the person's „Kein Eintrag“ of the rule's weekday (Monday without one). */
const person = (employeeId: number, extra: Partial<WarningRuleInput> = {}): WarningRuleInput =>
  ({ ...SCOPE, kind: 'missing_entry', employeeId, date: WEEK[extra.weekday ?? 0]!, ...extra })
/** A Pflichtdienst rule of the weekday, pressed at its warning of that day. */
const coverage = (coverageRuleId: number, weekday = 0, extra: Partial<WarningRuleInput> = {}): WarningRuleInput =>
  ({ ...SCOPE, kind: 'coverage', coverageRuleId, weekday, date: WEEK[weekday]!, ...extra })

describe('rules „Immer ausblenden…“', () => {
  let db: Db
  let leitung: SessionUser
  let traeger: SessionUser
  let anna: number
  let ben: number
  let krippe: number
  /** A rule stored as it is (the list, the names and the cascades; saving needs a current warning). */
  const insertRule = (values: Partial<typeof warningRules.$inferInsert> & { kind: string }) =>
    db.insert(warningRules).values({ facilityId: 1, createdAt: at.toISOString(), createdBy: leitung.id, createdByName: 'Anna', ...values })
      .returning().get().id
  const addCoverage = (values: { label?: string; start?: number; minCount?: number; groupId?: number; weekdays?: number } = {}) =>
    db.insert(coverageRules).values({ facilityId: 1, label: 'Frühdienst', start: 420, ...values }).returning().get().id

  beforeEach(() => {
    db = createTestDb()
    anna = addEmployee(db, 'Anna')
    ben = addEmployee(db, 'Ben')
    leitung = addUser(db, 'leitung', 'admin', anna)
    traeger = addUser(db, 'traeger', 'provider')
    krippe = addFacility(db, 'Krippe')
  })

  it('stores a rule per facility with who made it when, with the names it shows', () => {
    const { id } = saveWarningRule(db, 1, leitung, person(ben, { weekday: 0, until: '2026-12-31' }), at)
    expect(listWarningRules(db, 1)).toEqual([{
      id, kind: 'missing_entry', employeeId: ben, weekday: 0, groupId: null, coverageRuleId: null, variant: null, found: null, missing: null,
      until: '2026-12-31', employeeName: 'Ben', groupName: null, coverageLabel: null, createdByName: 'Anna', createdAt: at.toISOString(),
      changedByName: null, changedAt: null,
    }])
    expect(listWarningRules(db, krippe)).toEqual([])
  })

  it('names the group and the Pflichtdienst; a Pflichtdienst rule takes the numbers of the day\'s warning', () => {
    const bears = addGroup(db, 1, 'Bären')
    const ruleId = addCoverage({ groupId: bears, minCount: 2 })
    saveWarningRule(db, 1, leitung, coverage(ruleId), at)
    insertRule({ kind: 'edge', variant: 'opening', groupId: bears, weekday: 1, found: 0, missing: 2 })
    insertRule({ kind: 'edge', variant: 'closing', weekday: 4, found: 1, missing: 1 })
    expect(listWarningRules(db, 1).map(rule => [rule.kind, rule.groupName, rule.coverageLabel, rule.found, rule.missing])).toEqual([
      ['coverage', 'Bären', 'Frühdienst', 0, 2], ['edge', 'Bären', null, 0, 2], ['edge', null, null, 1, 1],
    ])
  })

  it('takes the numbers from the warning as the plan has it, never from the request; none there any more → 409', () => {
    const ruleId = addCoverage({ minCount: 2 })
    db.insert(entries).values({ employeeId: anna, date: MONDAY, kind: 'special', start: 420, end: 900, updatedAt: at.toISOString() }).run()
    // Numbers sent along (a made-up request) are not part of the input; the service reads Monday's 1 of 2.
    const crafted = { ...coverage(ruleId), found: 0, missing: 1000 } as WarningRuleInput
    saveWarningRule(db, 1, leitung, crafted, at)
    expect(listWarningRules(db, 1)).toMatchObject([{ found: 1, missing: 1 }])
    // No such warning on that day: a Saturday, a fully staffed day, a weekday the rule is not about.
    const another = addCoverage({ label: 'Spätdienst', start: 900 })
    expect(errorCode(() => saveWarningRule(db, 1, leitung, { ...coverage(another), date: '2026-10-10' }, at))).toBe('warning_rule_not_current')
    db.insert(entries).values({ employeeId: ben, date: WEEK[1]!, kind: 'special', start: 900, end: 1000, updatedAt: at.toISOString() }).run()
    expect(errorCode(() => saveWarningRule(db, 1, leitung, coverage(another, 1), at))).toBe('warning_rule_not_current')
    expect(errorCode(() => saveWarningRule(db, 1, leitung, { ...coverage(another, 2), date: WEEK[3]! }, at))).toBe('warning_rule_not_current')
    expect(errorCode(() => saveWarningRule(db, 1, leitung, person(ben, { weekday: 0, date: WEEK[1]! }), at))).toBe('warning_rule_not_current')
    expect(listWarningRules(db, 1)).toHaveLength(1)
  })

  it('never overwrites a rule of the same scope unseen: a new one is refused, the old stays as it was', () => {
    saveWarningRule(db, 1, leitung, person(ben, { until: '2026-12-31' }), at)
    const other = addUser(db, 'leitung2', 'admin')
    expect(errorCode(() => saveWarningRule(db, 1, other, person(ben), later))).toBe('warning_rule_exists')
    expect(listWarningRules(db, 1).map(rule => [rule.until, rule.createdByName, rule.changedAt])).toEqual([['2026-12-31', 'Anna', null]])
    // Only on Mondays is another rule.
    saveWarningRule(db, 1, other, person(ben, { weekday: 0 }), at)
    expect(listWarningRules(db, 1)).toHaveLength(2)
  })

  it('edits the rule the warning is about: its end, a person\'s weekday; keeps who made it, notes who changed it', () => {
    const { id } = saveWarningRule(db, 1, leitung, person(ben, { weekday: 0, until: '2026-10-31' }), at)
    const other = addUser(db, 'leitung2', 'admin')
    expect(saveWarningRule(db, 1, other, person(ben, { id, until: null }), later)).toEqual({ id })
    expect(listWarningRules(db, 1)).toMatchObject([{
      id, weekday: null, until: null, createdByName: 'Anna', createdAt: at.toISOString(), changedByName: 'leitung2', changedAt: later.toISOString(),
    }])
    // Not another person, not another facility's rule, not a rule of another kind, not a rule that is gone.
    expect(errorCode(() => saveWarningRule(db, 1, other, person(anna, { id }), later))).toBe('invalid_warning_rule')
    expect(errorCode(() => saveWarningRule(db, krippe, other, person(ben, { id }), later))).toBe('invalid_warning_rule')
    const coverageRule = saveWarningRule(db, 1, leitung, coverage(addCoverage()), at).id
    expect(errorCode(() => saveWarningRule(db, 1, other, person(ben, { id: coverageRule }), later))).toBe('invalid_warning_rule')
    expect(errorCode(() => saveWarningRule(db, 1, other, person(ben, { id: 9999 }), later))).toBe('warning_rule_not_found')
    // Editing into a scope another rule has: refused, not merged.
    const tuesdays = saveWarningRule(db, 1, leitung, person(ben, { weekday: 1 }), at).id
    expect(errorCode(() => saveWarningRule(db, 1, other, person(ben, { id: tuesdays, weekday: null, date: WEEK[1]! }), later)))
      .toBe('warning_rule_exists')
  })

  it('loosens the numbers on an edit from a worse warning, never tightens them', () => {
    const ruleId = addCoverage({ minCount: 2, weekdays: 1 })
    db.insert(entries).values({ employeeId: anna, date: MONDAY, kind: 'special', start: 420, end: 900, updatedAt: at.toISOString() }).run()
    const { id } = saveWarningRule(db, 1, leitung, coverage(ruleId), at)
    expect(listWarningRules(db, 1)).toMatchObject([{ id, found: 1, missing: 1 }])
    // From Monday 12.10. (nobody: 0 of 2), then from 05.10. again.
    saveWarningRule(db, 1, leitung, { ...coverage(ruleId), id, date: '2026-10-12' }, at)
    expect(listWarningRules(db, 1)).toMatchObject([{ id, found: 0, missing: 2 }])
    saveWarningRule(db, 1, leitung, { ...coverage(ruleId), id }, at)
    expect(listWarningRules(db, 1)).toMatchObject([{ id, found: 0, missing: 2 }])
  })

  it('refuses the legal hints (ArbZG, Mutterschutz, Jugendarbeitsschutz, Personalschlüssel, Kinderkrankentage)', () => {
    for (const kind of [
      'max_hours', 'max_hours_recorded', 'short_rest', 'short_rest_recorded', 'long_stretch', 'break_rule', 'maternity', 'work_limit',
      'youth', 'youth_birth_year', 'youth_birthday', 'staffing', 'child_sick_days',
    ]) {
      expect(errorCode(() => saveWarningRule(db, 1, leitung, person(ben, { kind } as Partial<WarningRuleInput>), at)), kind).toBe('warning_rule_legal')
    }
    const bears = addGroup(db, 1, 'Bären')
    expect(errorCode(() => saveWarningRule(db, 1, leitung, { ...SCOPE, kind: 'staffing', groupId: bears, weekday: 0, date: MONDAY } as never, at)))
      .toBe('warning_rule_legal')
    expect(listWarningRules(db, 1)).toEqual([])
  })

  it('refuses other kinds, a scope its kind does not have, a bad day, an end before today, and what belongs to another facility', () => {
    const invalid = (input: Partial<WarningRuleInput>, facilityId = 1) =>
      errorCode(() => saveWarningRule(db, facilityId, leitung, { ...person(ben), ...input } as WarningRuleInput, at))
    expect(invalid({ kind: 'long_absence_duty' } as Partial<WarningRuleInput>)).toBe('invalid_warning_rule')
    expect(invalid({ kind: 'training_conflict' } as Partial<WarningRuleInput>)).toBe('invalid_warning_rule')
    expect(invalid({ kind: 'made_up' } as Partial<WarningRuleInput>)).toBe('invalid_warning_rule')
    expect(invalid({ employeeId: null })).toBe('invalid_warning_rule')
    expect(invalid({ until: '2026-02-30' })).toBe('invalid_warning_rule')
    expect(invalid({ date: '2026-02-30' })).toBe('invalid_warning_rule')
    // The day before today (23.10.) is refused; today is the earliest end.
    expect(invalid({ until: '2026-10-22' })).toBe('warning_rule_until_past')
    // Ben works in facility 1, not in the Krippe; the Krippe's group and Pflichtdienst are not facility 1's.
    expect(invalid({}, krippe)).toBe('invalid_warning_rule')
    const krippeGroup = addGroup(db, krippe, 'Füchse')
    expect(invalid({ kind: 'edge', employeeId: null, groupId: krippeGroup, variant: 'opening', weekday: 0 })).toBe('invalid_warning_rule')
    const krippeRule = db.select().from(coverageRules).where(eq(coverageRules.facilityId, krippe)).get()!.id
    expect(invalid({ kind: 'coverage', employeeId: null, coverageRuleId: krippeRule, weekday: 0 })).toBe('invalid_warning_rule')
    expect(listWarningRules(db, 1)).toEqual([])
    expect(saveWarningRule(db, 1, leitung, person(ben, { until: '2026-10-23' }), at).id).toBeGreaterThan(0)
  })

  it('deletes a rule of the own facility only', () => {
    const { id } = saveWarningRule(db, 1, leitung, person(ben), at)
    expect(errorCode(() => deleteWarningRule(db, krippe, id))).toBe('warning_rule_not_found')
    deleteWarningRule(db, 1, id)
    expect(listWarningRules(db, 1)).toEqual([])
    expect(errorCode(() => deleteWarningRule(db, 1, id))).toBe('warning_rule_not_found')
  })

  it('goes with the person, the group and the Pflichtdienst it names; the creator\'s account only loses the link', () => {
    const bears = addGroup(db, 1, 'Bären')
    const ruleId = addCoverage({ label: 'Spätdienst', start: 900 })
    const other = addUser(db, 'leitung2', 'admin')
    saveWarningRule(db, 1, leitung, person(ben), at)
    insertRule({ kind: 'edge', groupId: bears, variant: 'closing', weekday: 0, found: 0, missing: 1 })
    saveWarningRule(db, 1, other, coverage(ruleId, 2), at)
    saveWarningRule(db, 1, leitung, person(anna), at)
    db.delete(employees).where(eq(employees.id, ben)).run()
    db.delete(groups).where(eq(groups.id, bears)).run()
    db.delete(coverageRules).where(eq(coverageRules.id, ruleId)).run()
    expect(listWarningRules(db, 1).map(rule => [rule.kind, rule.employeeId])).toEqual([['missing_entry', anna]])
    saveWarningRule(db, 1, other, person(anna, { weekday: 3 }), at)
    db.delete(users).where(eq(users.id, other.id)).run()
    expect(db.select({ by: warningRules.createdBy, name: warningRules.createdByName }).from(warningRules).all())
      .toEqual([{ by: leitung.id, name: 'Anna' }, { by: null, name: 'leitung2' }])
  })

  it('gives the plan of Leitung and Träger every rule of the facility, also those that ended; staff never', () => {
    saveWarningRule(db, 1, leitung, person(ben, { until: '2026-09-30', date: '2026-09-07' }), september)
    saveWarningRule(db, 1, leitung, person(ben, { weekday: 0, until: '2026-10-31' }), at)
    saveWarningRule(db, 1, leitung, person(anna), at)
    const plan = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23')
    expect(plan.admin!.warningRules.map(rule => [rule.employeeId, rule.until])).toEqual([[ben, '2026-09-30'], [ben, '2026-10-31'], [anna, null]])
    expect(getMonthPlan(db, traeger, 1, 2026, 10, '2026-10-23').admin!.warningRules).toHaveLength(3)
    releaseMonth(db, leitung, 1, 2026, 10, at)
    const staff = addUser(db, 'ben', 'observer', ben)
    expect(getMonthPlan(db, staff, 1, 2026, 10, '2026-10-23').admin).toBeNull()
  })

  it('hides the matching warnings of the plan: a person\'s Mondays, and an ended rule hides nothing', () => {
    // Ben has no entries in October: „Kein Eintrag“ on every working day; the rule hides the Mondays.
    saveWarningRule(db, 1, leitung, person(ben, { weekday: 0 }), at)
    saveWarningRule(db, 1, leitung, person(anna, { until: '2026-10-01', date: '2026-10-01' }), september)
    const admin = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23').admin!
    const { shown, hidden } = applyWarningRules(admin.warnings, admin.warningRules)
    const dates = (list: Warning[], employeeId: number) => list
      .filter(warning => warning.type === 'missing_entry' && warning.employeeId === employeeId).map(warning => warning.date)
    expect(dates(hidden.map(({ warning }) => warning), ben)).toEqual(['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'])
    expect(dates(shown, ben)).toContain('2026-10-06')
    expect(dates(shown, ben)).not.toContain('2026-10-05')
    // Anna's rule ended on 01.10.: only that day hidden.
    expect(dates(hidden.map(({ warning }) => warning), anna)).toEqual(['2026-10-01'])
  })

  it('shows a Pflichtdienst warning of the plan again when it gets worse: 1 of 2 hidden, 0 of 2 shown „trotz Regel“', () => {
    // „Frühdienst ab 7:00, 2 benötigt“ on Mondays; Anna is on it on 05.10. and 19.10., nobody on 12.10.
    const ruleId = addCoverage({ minCount: 2, weekdays: 1 })
    for (const date of ['2026-10-05', '2026-10-19']) {
      db.insert(entries).values({ employeeId: anna, date, kind: 'special', start: 420, end: 900, updatedAt: at.toISOString() }).run()
    }
    const coverageOf = (warnings: Warning[]) => warnings.filter(warning => warning.type === 'coverage' && warning.ruleId === ruleId)
    const first = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23').admin!
    const oneOfTwo = coverageOf(first.warnings).find(warning => warning.date === '2026-10-05')!
    expect(oneOfTwo).toMatchObject({ found: 1, required: 2 })
    // „Immer ausblenden…“ at it, as the dialog sends it.
    saveWarningRule(db, 1, leitung, { ...ruleScopeFor(oneOfTwo)!, date: oneOfTwo.date, until: null, id: null }, at)
    const admin = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23').admin!
    expect(admin.warningRules).toMatchObject([{ found: 1, missing: 1 }])
    const { shown, hidden, worse } = applyWarningRules(admin.warnings, admin.warningRules)
    expect(coverageOf(hidden.map(({ warning }) => warning)).map(warning => warning.date)).toEqual(['2026-10-05', '2026-10-19'])
    expect(coverageOf(shown).map(warning => [warning.date, (warning as { found: number }).found])).toEqual([['2026-10-12', 0], ['2026-10-26', 0]])
    expect(worse.map(({ warning }) => warning.date)).toEqual(['2026-10-12', '2026-10-26'])
    // „Immer ausblenden…“ again at the worse one edits that rule (accepting 0 of 2); then all are hidden.
    const zero = coverageOf(shown)[0]!
    const rule = ruleToEdit(admin.warningRules, zero)!
    saveWarningRule(db, 1, traeger, { ...ruleScopeFor(zero)!, date: zero.date, until: null, id: rule.id }, later)
    const after = getMonthPlan(db, leitung, 1, 2026, 10, '2026-10-23').admin!
    expect(after.warningRules).toMatchObject([{ id: rule.id, found: 0, missing: 2, createdByName: 'Anna', changedByName: 'traeger' }])
    expect(coverageOf(applyWarningRules(after.warnings, after.warningRules).shown)).toEqual([])
  })
})
