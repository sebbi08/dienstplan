import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, users } from '../../server/db/schema'
import { saveBundleOverride, saveRoleBundle } from '../../server/services/permissions'
import { getVisibility } from '../../server/services/visibility'
import { audienceOf, VISIBILITY_KEYS } from '../../shared/domain/visibility'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb } from '../helpers/fixtures'

describe('who sees data that is not for everybody (the badges „Nur Leitung und Träger“)', () => {
  let db: Db
  let traeger: SessionUser
  let leitung: SessionUser
  let anna: SessionUser
  let other: number
  let berta: SessionUser

  beforeEach(() => {
    db = createTestDb()
    other = addFacility(db, 'Haus B')
    traeger = addUser(db, 'traeger', 'provider')
    leitung = addUser(db, 'leitung', 'admin')
    anna = addUser(db, 'anna', 'observer', addEmployee(db, 'Anna'))
    addUser(db, 'greta', 'group_lead', addEmployee(db, 'Greta'))
    addUser(db, 'leitungb', 'admin', null, other)
    berta = addUser(db, 'berta', 'observer', addEmployee(db, 'Berta', { facilityId: other }))
  })

  it('names the Träger or both leaders for every right in the Grundeinstellung', () => {
    for (const viewer of [traeger, leitung]) {
      expect(getVisibility(db, viewer, 1)).toEqual({
        'children.manage': 'leaders', 'children.bank': 'leaders', 'employees.view': 'leaders', 'employees.personal': 'leaders',
        'employees.sensitive': 'provider', 'employees.payroll': 'provider', 'employees.contractView': 'provider',
        'employees.sickness': 'leaders', 'accidents.manage': 'leaders', 'time.manage': 'leaders', 'closures.manage': 'leaders',
        'plan.edit': 'leaders', 'visits.manage': 'leaders', 'visits.applicants.view': 'leaders',
      })
    }
  })

  it('drops a right the role Gruppenleitung or Mitarbeiter has, in every facility and without an account of the role', () => {
    saveRoleBundle(db, 'group_lead', 'childrenManage', true)
    saveRoleBundle(db, 'observer', 'employeesView', true)
    db.update(users).set({ active: false }).where(eq(users.username, 'greta')).run()
    for (const facilityId of [1, other]) {
      const answer = getVisibility(db, traeger, facilityId)
      expect(answer['children.manage']).toBeUndefined()
      expect(answer['employees.view']).toBeUndefined()
      expect(answer['children.bank']).toBe('leaders')
    }
  })

  it('drops a right one person has by an exception, only in that person\'s facility', () => {
    saveBundleOverride(db, berta.id, 'employeesView', 'grant')
    saveBundleOverride(db, berta.id, 'personal', 'grant')
    expect(getVisibility(db, leitung, 1)['employees.personal']).toBe('leaders')
    const there = getVisibility(db, traeger, other)
    expect(there['employees.personal']).toBeUndefined()
    expect(there['employees.view']).toBeUndefined()
    expect(there['employees.sickness']).toBe('leaders')
    // The exception goes with the person: after the move to facility 1 it counts there.
    db.update(employees).set({ facilityId: 1 }).where(eq(employees.id, berta.employeeId!)).run()
    expect(getVisibility(db, leitung, 1)['employees.personal']).toBeUndefined()
    expect(getVisibility(db, traeger, other)['employees.personal']).toBe('leaders')
  })

  it('counts an exception only while the account is active', () => {
    saveBundleOverride(db, anna.id, 'employeesView', 'grant')
    expect(getVisibility(db, leitung, 1)['employees.view']).toBeUndefined()
    db.update(users).set({ active: false }).where(eq(users.id, anna.id)).run()
    expect(getVisibility(db, leitung, 1)['employees.view']).toBe('leaders')
  })

  it('tells „nur Träger“ and „Leitung und Träger“ apart by the Leitung\'s own rights', () => {
    saveRoleBundle(db, 'admin', 'childrenBank', false)
    saveBundleOverride(db, leitung.id, 'contractView', 'grant')
    expect(getVisibility(db, traeger, 1)).toMatchObject({ 'children.bank': 'provider', 'employees.contractView': 'leaders' })
    expect(getVisibility(db, traeger, other)).toMatchObject({ 'children.bank': 'provider', 'employees.contractView': 'provider' })
  })

  it('tells a viewer who is neither Leitung nor Träger nothing, whatever rights they have', () => {
    saveBundleOverride(db, anna.id, 'childrenManage', 'grant')
    for (const role of ['observer', 'group_lead', 'terminal'] as const) {
      const answer = getVisibility(db, { role }, 1)
      expect(answer).toEqual({})
      expect(audienceOf(answer, ['children.manage'])).toBe('permission')
    }
  })

  it('names no one: only the rights and the two audiences', () => {
    saveBundleOverride(db, anna.id, 'employeesView', 'grant')
    const answer = getVisibility(db, leitung, 1)
    expect(Object.keys(answer).every(key => (VISIBILITY_KEYS as readonly string[]).includes(key))).toBe(true)
    expect(new Set(Object.values(answer))).toEqual(new Set(['leaders', 'provider']))
    expect(JSON.stringify(answer).toLowerCase()).not.toContain('anna')
  })
})
