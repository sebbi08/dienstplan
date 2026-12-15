import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employeeEmergencyContactLog, employeeEmergencyContacts, employees } from '../../server/db/schema'
import {
  CONTACT_LOG_KEEP, MAX_EMERGENCY_CONTACTS, addEmergencyContact, addMyEmergencyContact, deleteEmergencyContact, deleteMyEmergencyContact, listAllEmergencyContacts,
  listEmergencyContactChanges, listEmergencyContacts, listMyEmergencyContacts, reorderEmergencyContacts, reorderMyEmergencyContacts,
  updateEmergencyContact, updateMyEmergencyContact,
} from '../../server/services/emergencyContacts'
import { categoryHasData, deleteCategories, RETENTION_CATEGORIES } from '../../server/services/employeeDeletion'
import { effectivePermissions } from '../../shared/domain/permissionBundles'
import { flaggedPermissions } from '../helpers/rights'
import type { EmergencyContactInput, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-10-28'
const contact = (name: string, extra: Partial<EmergencyContactInput> = {}): EmergencyContactInput => ({
  name, relation: '', phone: '0171 1234567', phone2: '', note: '', ...extra,
})
const names = (employeeId: number, facilityId = 1) => listEmergencyContacts(db, facilityId, employeeId).map(row => row.name)

let db: Db
let anna: number
let ben: number
let hort: number
let hortEmployee: number
let leitung: SessionUser

beforeEach(() => {
  db = createTestDb()
  anna = addEmployee(db, 'Anna Beispiel')
  ben = addEmployee(db, 'Ben Muster')
  hort = addFacility(db, 'Hort')
  hortEmployee = addEmployee(db, 'Hanna Hort', { facilityId: hort })
  leitung = addUser(db, 'leitung', 'admin')
})

describe('emergency contacts of an employee', () => {
  it('adds at the end, trims, changes and deletes', () => {
    const first = addEmergencyContact(db, leitung, 1, anna, contact('  Max Beispiel ', {
      relation: ' Ehemann ', phone: ' 0171 1 ', phone2: ' 089 2 ', note: ' nur abends erreichbar ',
    }))
    const second = addEmergencyContact(db, leitung, 1, anna, contact('Erika Beispiel', { relation: 'Mutter' }))
    expect(listEmergencyContacts(db, 1, anna)).toMatchObject([
      { id: first, name: 'Max Beispiel', relation: 'Ehemann', phone: '0171 1', phone2: '089 2', note: 'nur abends erreichbar' },
      { id: second, name: 'Erika Beispiel', relation: 'Mutter', phone: '0171 1234567', phone2: '', note: '' },
    ])
    updateEmergencyContact(db, leitung, 1, second, contact('Erika B.', { phone: '0172 9', note: 'vormittags' }))
    expect(listEmergencyContacts(db, 1, anna)[1]).toMatchObject({ id: second, name: 'Erika B.', relation: '', phone: '0172 9', phone2: '', note: 'vormittags' })
    deleteEmergencyContact(db, leitung, 1, first)
    expect(names(anna)).toEqual(['Erika B.'])
    expect(names(ben)).toEqual([])
  })

  it('needs a name and a phone number', () => {
    expect(errorCode(() => addEmergencyContact(db, leitung, 1, anna, contact('  ')))).toBe('emergency_contact_name_required')
    expect(errorCode(() => addEmergencyContact(db, leitung, 1, anna, contact('Max', { phone: ' ' })))).toBe('emergency_contact_phone_required')
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    expect(errorCode(() => updateEmergencyContact(db, leitung, 1, id, contact('Max', { phone: '' })))).toBe('emergency_contact_phone_required')
    expect(names(anna)).toEqual(['Max'])
  })

  it('keeps the call order and re-orders only with exactly the employee\'s contacts', () => {
    const [a, b, c] = ['A', 'B', 'C'].map(name => addEmergencyContact(db, leitung, 1, anna, contact(name)))
    const other = addEmergencyContact(db, leitung, 1, ben, contact('Ben-Kontakt'))
    reorderEmergencyContacts(db, leitung, 1, anna, [c!, a!, b!])
    expect(names(anna)).toEqual(['C', 'A', 'B'])
    // A new one comes last.
    addEmergencyContact(db, leitung, 1, anna, contact('D'))
    expect(names(anna)).toEqual(['C', 'A', 'B', 'D'])
    const ids = listEmergencyContacts(db, 1, anna).map(row => row.id)
    expect(errorCode(() => reorderEmergencyContacts(db, leitung, 1, anna, ids.slice(1)))).toBe('invalid_order')
    expect(errorCode(() => reorderEmergencyContacts(db, leitung, 1, anna, [...ids.slice(1), other]))).toBe('invalid_order')
    expect(errorCode(() => reorderEmergencyContacts(db, leitung, 1, anna, [ids[0]!, ids[0]!, ids[1]!, ids[2]!]))).toBe('invalid_order')
    expect(names(anna)).toEqual(['C', 'A', 'B', 'D'])
    expect(names(ben)).toEqual(['Ben-Kontakt'])
  })

  it('stays within the facility', () => {
    const hortContact = addEmergencyContact(db, leitung, hort, hortEmployee, contact('Hort-Kontakt'))
    expect(errorCode(() => listEmergencyContacts(db, 1, hortEmployee))).toBe('employee_not_found')
    expect(errorCode(() => addEmergencyContact(db, leitung, 1, hortEmployee, contact('X')))).toBe('employee_not_found')
    expect(errorCode(() => reorderEmergencyContacts(db, leitung, 1, hortEmployee, [hortContact]))).toBe('employee_not_found')
    expect(errorCode(() => updateEmergencyContact(db, leitung, 1, hortContact, contact('X')))).toBe('emergency_contact_not_found')
    expect(errorCode(() => deleteEmergencyContact(db, leitung, 1, hortContact))).toBe('emergency_contact_not_found')
    expect(errorCode(() => deleteEmergencyContact(db, leitung, 1, 9999))).toBe('emergency_contact_not_found')
    expect(names(hortEmployee, hort)).toEqual(['Hort-Kontakt'])
  })
})

describe('who changed the emergency contacts and when', () => {
  const T1 = new Date('2026-11-30T08:00:00.000Z')
  const T2 = new Date('2026-12-01T09:30:00.000Z')
  const log = () => listEmergencyContactChanges(db, 1, anna).map(row => [row.action, row.byName, row.at])

  it('keeps the last change on the contact and every change in the log (Leitung: the username without a linked employee)', () => {
    const annaUser = addUser(db, 'anna', 'observer', anna)
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'), T1)
    expect(listEmergencyContacts(db, 1, anna)[0]).toMatchObject({ updatedByName: 'leitung', updatedAt: T1.toISOString() })
    updateMyEmergencyContact(db, annaUser, id, contact('Max', { phone: '0160 1' }), T2)
    expect(listEmergencyContacts(db, 1, anna)[0]).toMatchObject({ updatedByName: 'Anna Beispiel', updatedAt: T2.toISOString() })
    const second = addMyEmergencyContact(db, annaUser, contact('Eva'), T2)
    reorderEmergencyContacts(db, leitung, 1, anna, [second, id], T2)
    deleteMyEmergencyContact(db, annaUser, second, T2)
    // Newest first; no old values.
    expect(log()).toEqual([
      ['deleted', 'Anna Beispiel', T2.toISOString()], ['reordered', 'leitung', T2.toISOString()],
      ['added', 'Anna Beispiel', T2.toISOString()], ['changed', 'Anna Beispiel', T2.toISOString()], ['added', 'leitung', T1.toISOString()],
    ])
    // A reorder leaves the contact's own stamp alone.
    expect(listEmergencyContacts(db, 1, anna)[0]).toMatchObject({ updatedByName: 'Anna Beispiel' })
  })

  it('records nothing when nothing changes, nor a failed change', () => {
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'), T1)
    const other = addEmergencyContact(db, leitung, 1, anna, contact('Eva'), T1)
    updateEmergencyContact(db, leitung, 1, id, contact(' Max '), T2)
    reorderEmergencyContacts(db, leitung, 1, anna, [id, other], T2)
    expect(errorCode(() => updateEmergencyContact(db, leitung, 1, id, contact('')))).toBe('emergency_contact_name_required')
    expect(listEmergencyContacts(db, 1, anna)[0]).toMatchObject({ updatedAt: T1.toISOString() })
    expect(log().map(([action]) => action)).toEqual(['added', 'added'])
  })

  it(`keeps only the newest ${CONTACT_LOG_KEEP} changes per person`, () => {
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'), T1)
    addEmergencyContact(db, leitung, 1, ben, contact('Eva'), T1)
    for (let index = 0; index < CONTACT_LOG_KEEP + 5; index++) {
      updateEmergencyContact(db, leitung, 1, id, contact('Max', { phone: `0171 ${index}` }), T2)
    }
    const annaLog = db.select().from(employeeEmergencyContactLog).where(eq(employeeEmergencyContactLog.employeeId, anna)).all()
    expect(annaLog).toHaveLength(CONTACT_LOG_KEEP)
    expect(annaLog.every(row => row.action === 'changed')).toBe(true)
    // Another person's log stays.
    expect(listEmergencyContactChanges(db, 1, ben)).toHaveLength(1)
  })

  it('shows contacts from before without a stamp, and only the facility\'s employees\' logs', () => {
    db.insert(employeeEmergencyContacts).values({ employeeId: anna, name: 'Alt', phone: '1' }).run()
    expect(listEmergencyContacts(db, 1, anna)[0]).toMatchObject({ updatedAt: null, updatedByName: null })
    expect(errorCode(() => listEmergencyContactChanges(db, 1, hortEmployee))).toBe('employee_not_found')
  })
})

describe('the employee keeps their own emergency contacts', () => {
  let annaUser: SessionUser
  let benUser: SessionUser
  const own = (user: SessionUser) => listMyEmergencyContacts(db, user).map(row => row.name)

  beforeEach(() => {
    annaUser = addUser(db, 'anna', 'observer', anna)
    benUser = addUser(db, 'ben', 'observer', ben)
  })

  it('adds, changes, re-orders and deletes their own, with the same checks as the office form', () => {
    const max = addMyEmergencyContact(db, annaUser, contact(' Max ', { relation: ' Ehemann ', note: ' abends ' }))
    const eva = addMyEmergencyContact(db, annaUser, contact('Eva'))
    expect(listMyEmergencyContacts(db, annaUser)).toMatchObject([
      { id: max, name: 'Max', relation: 'Ehemann', note: 'abends' }, { id: eva, name: 'Eva' },
    ])
    updateMyEmergencyContact(db, annaUser, eva, contact('Eva B.', { phone2: '089 1' }))
    reorderMyEmergencyContacts(db, annaUser, [eva, max])
    expect(own(annaUser)).toEqual(['Eva B.', 'Max'])
    // Leitung sees exactly the same.
    expect(names(anna)).toEqual(['Eva B.', 'Max'])
    deleteMyEmergencyContact(db, annaUser, max)
    expect(own(annaUser)).toEqual(['Eva B.'])
    expect(errorCode(() => addMyEmergencyContact(db, annaUser, contact(' ')))).toBe('emergency_contact_name_required')
    expect(errorCode(() => addMyEmergencyContact(db, annaUser, contact('X', { phone: '' })))).toBe('emergency_contact_phone_required')
    expect(errorCode(() => updateMyEmergencyContact(db, annaUser, eva, contact('Eva', { phone: ' ' })))).toBe('emergency_contact_phone_required')
    expect(errorCode(() => reorderMyEmergencyContacts(db, annaUser, [eva, eva]))).toBe('invalid_order')
    expect(own(annaUser)).toEqual(['Eva B.'])
  })

  it('never touches anybody else\'s contacts (404, as if they did not exist)', () => {
    const bens = addEmergencyContact(db, leitung, 1, ben, contact('Ben-Kontakt'))
    const hortContact = addEmergencyContact(db, leitung, hort, hortEmployee, contact('Hort-Kontakt'))
    const mine = addMyEmergencyContact(db, annaUser, contact('Max'))
    for (const id of [bens, hortContact, 9999]) {
      expect(errorCode(() => updateMyEmergencyContact(db, annaUser, id, contact('X')))).toBe('emergency_contact_not_found')
      expect(errorCode(() => deleteMyEmergencyContact(db, annaUser, id))).toBe('emergency_contact_not_found')
    }
    expect(errorCode(() => reorderMyEmergencyContacts(db, annaUser, [bens]))).toBe('invalid_order')
    expect(errorCode(() => reorderMyEmergencyContacts(db, annaUser, [mine, bens]))).toBe('invalid_order')
    expect(own(benUser)).toEqual(['Ben-Kontakt'])
    expect(listMyEmergencyContacts(db, benUser)[0]).toMatchObject({ updatedByName: 'leitung' })
    expect(names(hortEmployee, hort)).toEqual(['Hort-Kontakt'])
    expect(own(annaUser)).toEqual(['Max'])
    expect(db.select().from(employeeEmergencyContactLog).all().filter(row => row.employeeId === ben)).toHaveLength(1)
  })

  it('needs an own account linked to an employee: never the tablet, never an account without a person', () => {
    const tablet = addUser(db, 'tablet', 'terminal')
    // Even a tablet account that somehow carried an employee link is refused.
    const tabletWithLink = { ...tablet, employeeId: anna }
    const leitungOnly = addUser(db, 'leitung2', 'admin')
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    for (const user of [tablet, tabletWithLink, leitungOnly]) {
      expect(errorCode(() => listMyEmergencyContacts(db, user))).toBe('no_employee')
      expect(errorCode(() => addMyEmergencyContact(db, user, contact('X')))).toBe('no_employee')
      expect(errorCode(() => updateMyEmergencyContact(db, user, id, contact('X')))).toBe('no_employee')
      expect(errorCode(() => deleteMyEmergencyContact(db, user, id))).toBe('no_employee')
      expect(errorCode(() => reorderMyEmergencyContacts(db, user, [id]))).toBe('no_employee')
    }
    expect(names(anna)).toEqual(['Max'])
  })

  it(`allows at most ${MAX_EMERGENCY_CONTACTS} contacts per person, own or entered by the Leitung; a deleted one frees a place`, () => {
    for (let index = 0; index < MAX_EMERGENCY_CONTACTS - 1; index++) addEmergencyContact(db, leitung, 1, anna, contact(`K${index}`))
    const last = addMyEmergencyContact(db, annaUser, contact('Letzter'))
    expect(errorCode(() => addMyEmergencyContact(db, annaUser, contact('Zu viel')))).toBe('emergency_contact_limit')
    expect(errorCode(() => addEmergencyContact(db, leitung, 1, anna, contact('Zu viel')))).toBe('emergency_contact_limit')
    expect(own(annaUser)).toHaveLength(MAX_EMERGENCY_CONTACTS)
    // Nothing logged for the refused ones; others are not affected.
    expect(listEmergencyContactChanges(db, 1, anna)).toHaveLength(MAX_EMERGENCY_CONTACTS)
    addMyEmergencyContact(db, benUser, contact('Ben-Kontakt'))
    deleteMyEmergencyContact(db, annaUser, last)
    addMyEmergencyContact(db, annaUser, contact('Neu'))
    expect(own(annaUser)).toHaveLength(MAX_EMERGENCY_CONTACTS)
  })

  it('Leitung still edits the contacts the employee entered', () => {
    const id = addMyEmergencyContact(db, annaUser, contact('Max'))
    updateEmergencyContact(db, leitung, 1, id, contact('Max M.'))
    expect(own(annaUser)).toEqual(['Max M.'])
    deleteEmergencyContact(db, leitung, 1, id)
    expect(own(annaUser)).toEqual([])
  })
})

describe('the print list of all emergency contacts', () => {
  it('lists the employees who have not left, in the staff list order, each with their contacts in call order', () => {
    const left = addEmployee(db, 'Lars Weg', { leftOn: '2026-10-27' })
    const leavingToday = addEmployee(db, 'Lisa Heute', { leftOn: TODAY })
    addEmergencyContact(db, leitung, 1, left, contact('Weg-Kontakt'))
    const [x, y] = ['X', 'Y'].map(name => addEmergencyContact(db, leitung, 1, ben, contact(name, { relation: 'Vater' })))
    reorderEmergencyContacts(db, leitung, 1, ben, [y!, x!])
    addEmergencyContact(db, leitung, hort, hortEmployee, contact('Hort-Kontakt'))
    // The staff list order: sort order, then name.
    db.update(employees).set({ sortOrder: 0 }).where(eq(employees.id, ben)).run()

    expect(listAllEmergencyContacts(db, 1, TODAY).map(row => [row.name, row.contacts.map(item => item.name)])).toEqual([
      ['Ben Muster', ['Y', 'X']],
      ['Anna Beispiel', []],
      ['Lisa Heute', []],
    ])
    expect(listAllEmergencyContacts(db, 1, TODAY)[0]).toMatchObject({ employeeId: ben, contacts: [{ id: y, relation: 'Vater' }, { id: x }] })
    expect(listAllEmergencyContacts(db, 1, TODAY)[2]!.employeeId).toBe(leavingToday)
    expect(listAllEmergencyContacts(db, hort, TODAY).map(row => row.contacts.map(item => item.name))).toEqual([['Hort-Kontakt']])
  })
})

describe('retention and deletion', () => {
  it('belongs to the immediate category: categoryHasData sees it, deleteImmediateData removes only that employee\'s', () => {
    db.update(employees).set({ leftOn: '2026-03-15' }).where(eq(employees.id, anna)).run()
    expect(categoryHasData(db, anna).immediate).toBe(false)
    addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    addEmergencyContact(db, leitung, 1, ben, contact('Eva'))
    expect(categoryHasData(db, anna)).toEqual({ immediate: true, inspection: false, payroll: false, time: true, assessment: false, bem: false, maternity: false, paidOvertime: false })
    const counts = db.transaction(tx => deleteCategories(tx, anna, ['immediate']))
    expect(counts.immediate).toBeGreaterThanOrEqual(1)
    expect(names(anna)).toEqual([])
    expect(names(ben)).toEqual(['Eva'])
    expect(categoryHasData(db, anna).immediate).toBe(false)
    expect(db.transaction(tx => deleteCategories(tx, anna, ['immediate'])).immediate).toBe(0)
    expect(RETENTION_CATEGORIES).toContain('immediate')
  })

  it('goes with its employee (ON DELETE CASCADE)', () => {
    addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    addEmergencyContact(db, leitung, 1, ben, contact('Eva'))
    db.delete(employees).where(eq(employees.id, anna)).run()
    expect(db.select({ name: employeeEmergencyContacts.name }).from(employeeEmergencyContacts).all()).toEqual([{ name: 'Eva' }])
    expect(db.select({ employeeId: employeeEmergencyContactLog.employeeId }).from(employeeEmergencyContactLog).all()).toEqual([{ employeeId: ben }])
    expect(db.all(sql`PRAGMA foreign_key_check`)).toEqual([])
  })

  it('the change log goes with the contacts (immediate category), also once all contacts were deleted', () => {
    db.update(employees).set({ leftOn: '2026-03-15' }).where(eq(employees.id, anna)).run()
    const id = addEmergencyContact(db, leitung, 1, anna, contact('Max'))
    deleteEmergencyContact(db, leitung, 1, id)
    addEmergencyContact(db, leitung, 1, ben, contact('Eva'))
    expect(categoryHasData(db, anna).immediate).toBe(true)
    db.transaction(tx => deleteCategories(tx, anna, ['immediate']))
    expect(listEmergencyContactChanges(db, 1, anna)).toEqual([])
    expect(listEmergencyContactChanges(db, 1, ben)).toHaveLength(1)
    expect(categoryHasData(db, anna).immediate).toBe(false)
  })
})

describe('who gets the emergency contacts', () => {
  const ROUTES = [
    'emergency-contacts.get.ts', 'employees/[id]/emergency-contacts.get.ts', 'employees/[id]/emergency-contacts.post.ts',
    'employees/[id]/emergency-contacts/order.post.ts', 'employee-emergency-contacts/[id].put.ts',
    'employee-emergency-contacts/[id].delete.ts', 'employees/[id]/emergency-contacts/history.get.ts',
  ]
  /** The employee's own contacts: any own account (never the tablet); the employee follows from the session alone. */
  const OWN_ROUTES = [
    'my/emergency-contacts.get.ts', 'my/emergency-contacts.post.ts', 'my/emergency-contacts/[id].put.ts',
    'my/emergency-contacts/[id].delete.ts', 'my/emergency-contacts/order.post.ts',
  ]
  const fixture = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'route-access-before.json'), 'utf8')) as
    Record<string, string[]>

  it('only Träger and Leitung, never a Mitarbeiter or the tablet', () => {
    for (const route of ROUTES) expect(fixture[route], route).toEqual(['provider', 'admin'])
    const observer = flaggedPermissions('observer', { canEditChildren: true })
    expect(observer.has('employees.view')).toBe(false)
    expect(observer.has('employees.edit')).toBe(false)
    expect(effectivePermissions({ role: 'terminal' }).size).toBe(0)
  })

  const source = (route: string) => readFileSync(join(process.cwd(), 'server', 'api', ...route.split('/')), 'utf8')

  // The tablet's refusal and the own-only rule are tested on the routes themselves (tests/api/emergencyContactRoutes.test.ts).
  it('the own contacts: every own account, never the tablet', () => {
    for (const route of OWN_ROUTES) expect(fixture[route], route).toEqual(['provider', 'admin', 'group_lead', 'observer'])
  })

  // The consenting colleagues at the unlocked tablet (terminal/staff-emergency-contacts, served by staffEmergencyConsent)
  // and the own contacts above; no other my/* or tablet route.
  it('is in no other my/* or tablet route', () => {
    for (const route of Object.keys(fixture).filter(route => route.startsWith('my/') || route.startsWith('terminal/'))) {
      // The tablet's list „Notfallkontakte Team“: unlocked (GET) or with name and PIN from the start page (POST), both
      // through the consent's service (only who agreed, never the note).
      if (route.startsWith('terminal/staff-emergency-contacts.')) expect(source(route), route).toContain('staffEmergencyConsent')
      else if (OWN_ROUTES.includes(route)) expect(source(route), route).toContain('services/emergencyContacts')
      else expect(source(route), route).not.toMatch(/emergencyContact|EmergencyContact/)
    }
  })
})
