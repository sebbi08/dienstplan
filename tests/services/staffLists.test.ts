import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees, staffLists } from '../../server/db/schema'
import { deleteCategories } from '../../server/services/employeeDeletion'
import { createEmployee, getEmployee, setContract, updateEmployee } from '../../server/services/employees'
import {
  createStaffList, deleteStaffList, listStaffLists, staffListExcel, updateStaffList, viewStaffList,
} from '../../server/services/staffLists'
import { employeeUpdateSchema, staffListSchema } from '../../server/schemas'
import { PERMISSION_KEYS, type PermissionKey } from '../../shared/domain/permissions'
import type { Gender, StaffListDefinition } from '../../shared/domain/staffLists'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addUser, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-12-09'
const ALL = new Set(PERMISSION_KEYS)

const definition = (fields: Partial<StaffListDefinition> = {}): StaffListDefinition => ({
  name: 'Betriebsarzt', columns: ['firstName', 'lastName', 'birthDate', 'gender', 'group', 'job', 'employedSince', 'phone'],
  audience: 'all', groupIds: [], employeeIds: [], withLeft: false, sort: 'lastName', ...fields,
})

describe('Mitarbeitende → „Listen“', () => {
  let db: Db
  let traeger: SessionUser
  let leitung: SessionUser
  let anna: number
  let ben: number
  let igel: number
  /** A Leitung with only the staff list and the personal data (no contract, no sensitive data). */
  const withKeys = (user: SessionUser, keys: PermissionKey[]): SessionUser => ({ ...user, permissions: new Set(keys) })

  beforeEach(() => {
    db = createTestDb()
    igel = addGroup(db, 1, 'Igel')
    anna = addEmployee(db, 'Anna Maria Müller', { groupId: igel })
    ben = addEmployee(db, 'Ben Albers')
    addEmployee(db, 'Carla Zettel', { leftOn: '2026-06-30' })
    traeger = { ...addUser(db, 'traeger', 'provider'), permissions: ALL }
    leitung = withKeys(addUser(db, 'leitung', 'admin'), ['employees.view', 'employees.personal'])
    updateEmployee(db, 1, anna, {
      name: 'Anna Maria Müller', shortName: 'AM', leftOn: null,
      personal: {
        birthYear: 1988, street: 'Lindenweg 4', postalCode: '79098', city: 'Freiburg', phone: '0170 1234567', email: null,
        firstName: 'Anna Maria', lastName: 'Müller', gender: 'female',
      },
      sensitive: { nationality: 'deutsch', disability: true, disabilityDegree: 50, disabilityEqual: false, disabilityUntil: null },
      birthday: '03-14',
    }, ALL, TODAY)
    setContract(db, 1, anna, { personnelNumber: '1042', employedSince: '2019-03-01', jobKey: 'educator', jobOther: null, payGroup: 'S 8a', payLevel: 3 })
  })

  it('saves, lists, changes and deletes the facility\'s lists', () => {
    const id = createStaffList(db, 1, traeger, definition(), new Date('2026-12-09T08:00:00Z'))
    expect(listStaffLists(db, 1, traeger.permissions)).toEqual([{
      id, name: 'Betriebsarzt', columnCount: 8, hiddenCount: 0, audience: 'all', updatedAt: '2026-12-09T08:00:00.000Z', updatedBy: 'traeger',
    }])
    // The Leitung sees the same list, with the two contract columns counted as hidden.
    expect(listStaffLists(db, 1, leitung.permissions)[0]).toMatchObject({ columnCount: 8, hiddenCount: 2 })
    updateStaffList(db, 1, traeger, id, definition({ name: ' Betriebsarzt 2027 ', columns: ['lastName', 'firstName', 'lastName'] }))
    expect(viewStaffList(db, 1, traeger, id, TODAY).list).toMatchObject({ name: 'Betriebsarzt 2027', columns: ['lastName', 'firstName'] })
    deleteStaffList(db, 1, id)
    expect(listStaffLists(db, 1, traeger.permissions)).toEqual([])
  })

  it('keeps the lists per facility: another facility\'s list is not found, its people are never on it', () => {
    const other = addFacility(db, 'Kita Regenbogen')
    const stranger = addEmployee(db, 'Fremd Person', { facilityId: other })
    const id = createStaffList(db, 1, traeger, definition({ audience: 'persons', employeeIds: [anna, stranger] }))
    expect(viewStaffList(db, 1, traeger, id, TODAY).list.employeeIds).toEqual([anna])
    expect(listStaffLists(db, other, ALL)).toEqual([])
    expect(errorCode(() => viewStaffList(db, other, traeger, id, TODAY))).toBe('staff_list_not_found')
    expect(errorCode(() => updateStaffList(db, other, traeger, id, definition()))).toBe('staff_list_not_found')
    expect(errorCode(() => deleteStaffList(db, other, id))).toBe('staff_list_not_found')
    expect(errorCode(() => staffListExcel(db, other, traeger, id, TODAY))).toBe('staff_list_not_found')
    // A whole facility goes with its lists.
    const otherList = createStaffList(db, other, traeger, definition())
    expect(db.select().from(staffLists).where(eq(staffLists.id, otherList)).get()).toBeTruthy()
  })

  it('shows the current data, filtered by who is on it', () => {
    const all = createStaffList(db, 1, traeger, definition({ columns: ['name', 'group'] }))
    expect(viewStaffList(db, 1, traeger, all, TODAY).table.rows.map(row => row.cells)).toEqual([['Ben Albers', 'Springer'], ['Anna Maria Müller', 'Igel']])
    updateStaffList(db, 1, traeger, all, definition({ columns: ['name', 'group'], withLeft: true }))
    expect(viewStaffList(db, 1, traeger, all, TODAY).table.rows.map(row => row.cells[0])).toEqual(['Ben Albers', 'Anna Maria Müller', 'Carla Zettel'])
    const groups = createStaffList(db, 1, traeger, definition({ columns: ['name'], audience: 'groups', groupIds: [igel, 9999] }))
    expect(viewStaffList(db, 1, traeger, groups, TODAY).list.groupIds).toEqual([igel])
    expect(viewStaffList(db, 1, traeger, groups, TODAY).table.rows.map(row => row.id)).toEqual([anna])
    const persons = createStaffList(db, 1, traeger, definition({ columns: ['name'], audience: 'persons', employeeIds: [ben] }))
    expect(viewStaffList(db, 1, traeger, persons, TODAY).table.rows.map(row => row.id)).toEqual([ben])
    // Changed data show up at once (nothing of them is stored with the list).
    db.update(employees).set({ name: 'Ben Albers-Neu' }).where(eq(employees.id, ben)).run()
    expect(viewStaffList(db, 1, traeger, persons, TODAY).table.rows[0]!.cells).toEqual(['Ben Albers-Neu'])
  })

  it('checks the definition', () => {
    expect(errorCode(() => createStaffList(db, 1, traeger, definition({ name: '  ' })))).toBe('staff_list_name_required')
    expect(errorCode(() => createStaffList(db, 1, traeger, definition({ columns: [] })))).toBe('staff_list_columns_required')
    expect(errorCode(() => createStaffList(db, 1, traeger, definition({ audience: 'groups', groupIds: [9999] })))).toBe('staff_list_groups_required')
    expect(errorCode(() => createStaffList(db, 1, traeger, definition({ audience: 'persons', employeeIds: [] })))).toBe('staff_list_persons_required')
    expect(staffListSchema.safeParse({ ...definition(), columns: ['iban'] }).success).toBe(false)
    expect(staffListSchema.safeParse({ ...definition(), sort: 'random' }).success).toBe(false)
    expect(staffListSchema.safeParse(definition()).success).toBe(true)
  })

  it('never sends a viewer values of a column they may not see in the personnel file, even when the saved list has it', () => {
    const id = createStaffList(db, 1, traeger, definition({ columns: ['name', 'job', 'employedSince', 'personnelNumber', 'nationality', 'disability', 'birthDate'] }))
    const full = JSON.stringify(viewStaffList(db, 1, traeger, id, TODAY).table)
    for (const value of ['Erzieher/in', '01.03.2019', '1042', 'deutsch', 'GdB 50', '14.03.1988']) expect(full, value).toContain(value)
    for (const viewer of [leitung, withKeys(leitung, ['employees.view'])]) {
      const view = viewStaffList(db, 1, viewer, id, TODAY)
      const text = JSON.stringify(view)
      for (const value of ['Erzieher', '2019', '1042', 'deutsch', 'GdB']) expect(text, value).not.toContain(value)
      expect(view.table.columns.filter(column => column.hidden).map(column => column.key)).toEqual(
        viewer === leitung
          ? ['job', 'employedSince', 'personnelNumber', 'nationality', 'disability']
          : ['job', 'employedSince', 'personnelNumber', 'nationality', 'disability', 'birthDate'],
      )
      const csv = staffListExcel(db, 1, viewer, id, TODAY).body
      for (const value of ['Erzieher', '2019', '1042', 'deutsch', 'GdB']) expect(csv, value).not.toContain(value)
    }
    expect(JSON.stringify(viewStaffList(db, 1, withKeys(leitung, ['employees.view']), id, TODAY))).not.toContain('1988')
  })

  it('lets a viewer add only columns they may see, and keep or remove the others when editing', () => {
    expect(errorCode(() => createStaffList(db, 1, leitung, definition({ columns: ['name', 'nationality'] })))).toBe('forbidden')
    const id = createStaffList(db, 1, traeger, definition({ columns: ['name', 'nationality'] }))
    // The Leitung changes the order and adds a column of her own: the Träger's column stays.
    updateStaffList(db, 1, leitung, id, definition({ columns: ['nationality', 'name', 'phone'] }))
    expect(viewStaffList(db, 1, traeger, id, TODAY).list.columns).toEqual(['nationality', 'name', 'phone'])
    expect(errorCode(() => updateStaffList(db, 1, leitung, id, definition({ columns: ['name', 'nationality', 'job'] })))).toBe('forbidden')
    updateStaffList(db, 1, leitung, id, definition({ columns: ['name'] }))
    expect(viewStaffList(db, 1, traeger, id, TODAY).list.columns).toEqual(['name'])
    expect(viewStaffList(db, 1, traeger, id, TODAY).list.updatedBy).toBe('leitung')
  })

  it('skips a stored column key the catalogue no longer knows, and leaves the Gruppe empty without groups', () => {
    const id = createStaffList(db, 1, traeger, definition({ columns: ['name', 'group'] }))
    db.update(staffLists).set({ columns: ['name', 'retired' as never, 'group'] }).where(eq(staffLists.id, id)).run()
    expect(listStaffLists(db, 1, leitung.permissions)[0]).toMatchObject({ columnCount: 2, hiddenCount: 0 })
    expect(viewStaffList(db, 1, leitung, id, TODAY).list.columns).toEqual(['name', 'group'])
    updateStaffList(db, 1, leitung, id, definition({ columns: ['name', 'group'] }))
    const other = addFacility(db, 'Kita ohne Gruppen')
    addEmployee(db, 'Olga Ohne', { facilityId: other })
    const list = createStaffList(db, other, traeger, definition({ columns: ['name', 'group'] }))
    expect(viewStaffList(db, other, traeger, list, TODAY).table.rows.map(row => row.cells)).toEqual([['Olga Ohne', '']])
  })

  it('names the Excel file after the list and says who made it', () => {
    const id = createStaffList(db, 1, traeger, definition({ name: 'Betriebsarzt', columns: ['lastName', 'firstName', 'phone'] }))
    const file = staffListExcel(db, 1, traeger, id, TODAY)
    expect(file.filename).toBe('Liste-Betriebsarzt-2026-12-09.csv')
    expect(file.body).toContain('Erstellt von;traeger')
    expect(file.body).toContain('Nachname;Vorname;Telefon')
    expect(file.body).toContain('Müller;Anna Maria;0170 1234567')
  })
})

describe('the personnel file fields Vorname, Nachname and Geschlecht', () => {
  let db: Db
  beforeEach(() => {
    db = createTestDb()
  })

  it('prefills Vorname and Nachname of a new employee from the name', () => {
    const admin = addUser(db, 'leitung', 'admin')
    const id = createEmployee(db, admin, 1, { name: '  Anna   Maria Müller ', shortName: 'AM', weeklyMinutes: 2340, validFrom: '2026-12-01' })
    expect(getEmployee(db, 1, id, TODAY, ALL).personal).toMatchObject({ firstName: 'Anna Maria', lastName: 'Müller', gender: null })
    const single = createEmployee(db, admin, 1, { name: 'Müller', shortName: 'MÜ', weeklyMinutes: 2340, validFrom: '2026-12-01' })
    expect(getEmployee(db, 1, single, TODAY, ALL).personal).toMatchObject({ firstName: null, lastName: 'Müller' })
    // The display name stays as typed (trimmed).
    expect(getEmployee(db, 1, id, TODAY, ALL).name).toBe('Anna   Maria Müller')
  })

  it('changes them with the personal block only, keeps them when left out, and checks the Geschlecht', () => {
    const anna = addEmployee(db, 'Anna')
    const base = { name: 'Anna', shortName: 'AN', leftOn: null }
    const personal = { birthYear: null, street: null, postalCode: null, city: null, phone: null, email: null }
    updateEmployee(db, 1, anna, { ...base, personal: { ...personal, firstName: ' Anna ', lastName: 'Muster', gender: 'diverse' } }, ALL, TODAY)
    expect(getEmployee(db, 1, anna, TODAY, ALL).personal).toMatchObject({ firstName: 'Anna', lastName: 'Muster', gender: 'diverse' })
    // Left out (the follow-up birth year update of a new employee): unchanged.
    updateEmployee(db, 1, anna, { ...base, personal: { ...personal, birthYear: 1990 } }, ALL, TODAY)
    expect(getEmployee(db, 1, anna, TODAY, ALL).personal).toMatchObject({ firstName: 'Anna', lastName: 'Muster', gender: 'diverse' })
    updateEmployee(db, 1, anna, { ...base, personal: { ...personal, gender: null, firstName: '' } }, ALL, TODAY)
    expect(getEmployee(db, 1, anna, TODAY, ALL).personal).toMatchObject({ firstName: null, gender: null })
    expect(errorCode(() => updateEmployee(db, 1, anna, { ...base, personal: { ...personal, gender: 'x' as Gender } }, ALL, TODAY))).toBe('gender_invalid')
    expect(employeeUpdateSchema.safeParse({ ...base, personal: { ...personal, gender: 'x' } }).success).toBe(false)
    expect(employeeUpdateSchema.safeParse({ ...base, personal: { ...personal, gender: 'male' } }).success).toBe(true)
    // Without employees.personal neither seen nor changed.
    const leitungOhne = new Set<PermissionKey>(['employees.view', 'employees.edit'])
    expect(getEmployee(db, 1, anna, TODAY, leitungOhne)).not.toHaveProperty('personal')
    expect(errorCode(() => updateEmployee(db, 1, anna, { ...base, personal: { ...personal, gender: 'male' } }, leitungOhne, TODAY))).toBe('forbidden')
  })

  it('takes Vorname and Nachname along when the name changes, unless they were changed by hand', () => {
    const admin = addUser(db, 'leitung', 'admin')
    const anna = createEmployee(db, admin, 1, { name: 'Anna Müller', shortName: 'AM', weeklyMinutes: 2340, validFrom: '2026-12-01' })
    const rename = (name: string, permissions: ReadonlySet<PermissionKey>, personal?: object) =>
      updateEmployee(db, 1, anna, { name, shortName: 'AM', leftOn: null, ...(personal ? { personal: personal as never } : {}) }, permissions, TODAY)
    const parts = () => db.select({ firstName: employees.firstName, lastName: employees.lastName }).from(employees).where(eq(employees.id, anna)).get()
    // Also for an editor without the personal data right (the parts come from the name they typed).
    rename('Anna Schmidt', new Set<PermissionKey>(['employees.view', 'employees.edit']))
    expect(parts()).toEqual({ firstName: 'Anna', lastName: 'Schmidt' })
    // The Stammdaten form sends the stored parts along: they still follow.
    const block = { birthYear: null, street: null, postalCode: null, city: null, phone: null, email: null }
    rename('Anna Maria Schmidt', ALL, { ...block, firstName: 'Anna', lastName: 'Schmidt' })
    expect(parts()).toEqual({ firstName: 'Anna Maria', lastName: 'Schmidt' })
    // Changed by hand: they stay with the next change of name.
    rename('Anna Maria Schmidt', ALL, { ...block, firstName: 'Anna Maria', lastName: 'von Schmidt' })
    rename('Anna Maria Schulz', ALL)
    expect(parts()).toEqual({ firstName: 'Anna Maria', lastName: 'von Schmidt' })
  })

  it('clears them with the other personal data after leaving („sofort“)', () => {
    const anna = addEmployee(db, 'Anna Muster', { leftOn: '2026-06-30' })
    db.update(employees).set({ firstName: 'Anna', lastName: 'Muster', gender: 'female' }).where(eq(employees.id, anna)).run()
    db.transaction(tx => deleteCategories(tx, anna, ['immediate']))
    expect(db.select().from(employees).where(eq(employees.id, anna)).get()).toMatchObject({
      name: 'Anna Muster', firstName: null, lastName: null, gender: null,
    })
  })
})
