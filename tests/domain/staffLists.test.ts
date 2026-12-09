import { describe, expect, it } from 'vitest'
import { de } from '../../app/locales/de'
import { NO_GENDER, personalFieldsOf, personalInput } from '../../app/utils/personnel'
import {
  hiddenLabels, moveColumn, staffListBody, staffListFormOf, staffListFormValid, toggleColumn, columnPicker,
} from '../../app/utils/staffLists'
import type { PermissionKey } from '../../shared/domain/permissions'
import {
  allowedColumns, followedNameParts, genderError, HIDDEN_CELL, namePartsFit, splitName, staffListCsv, staffListFileName, staffListMembers, staffListTable,
  STAFF_LIST_COLUMNS, STAFF_LIST_JOB_LABELS, STAFF_LIST_QUALIFICATION_LABELS, type StaffListDefinition, type StaffListSource,
} from '../../shared/domain/staffLists'
import type { StaffListDto } from '../../shared/types/api'

const TODAY = '2026-12-09'

const source = (fields: Partial<StaffListSource> & Pick<StaffListSource, 'id' | 'name'>): StaffListSource => ({
  shortName: '', firstName: null, lastName: null, gender: null, birthday: null, birthYear: null, street: null, postalCode: null,
  city: null, phone: null, email: null, groupId: null, groupName: null, facilityName: 'Kita Sonnenschein', qualification: null,
  weeklyMinutes: null, leftOn: null, jobKey: null, jobOther: null, employedSince: null, personnelNumber: null, payGroup: null,
  payLevel: null, fixedTermUntil: null, probationUntil: null, nationality: null, disability: false, disabilityDegree: null,
  disabilityEqual: false, disabilityUntil: null, ...fields,
})

const ANNA = source({
  id: 1, name: 'Anna Maria Müller', firstName: 'Anna Maria', lastName: 'Müller', gender: 'female', birthday: '03-14', birthYear: 1988,
  phone: '+49 170 1234567', groupId: 10, groupName: 'Igel', qualification: 'fachkraft', weeklyMinutes: 1170, jobKey: 'educator',
  employedSince: '2019-03-01', personnelNumber: '1042', payGroup: 'S 8a', payLevel: 3, nationality: 'deutsch', disability: true,
  disabilityDegree: 50, street: 'Lindenweg 4', postalCode: '79098', city: 'Freiburg',
})
const BEN = source({ id: 2, name: 'Ben Albers', firstName: 'Ben', lastName: 'Albers', groupId: null, weeklyMinutes: 2340, jobKey: 'other', jobOther: 'Hausmeister' })
const CARLA = source({ id: 3, name: 'Carla Zettel', leftOn: '2026-06-30', groupId: 11, groupName: 'Bären' })

const definition = (fields: Partial<StaffListDefinition> = {}): StaffListDefinition => ({
  name: 'Betriebsarzt', columns: ['firstName', 'lastName', 'birthDate', 'gender', 'group', 'job', 'employedSince', 'phone'],
  audience: 'all', groupIds: [], employeeIds: [], withLeft: false, sort: 'lastName', ...fields,
})

const canOf = (...keys: PermissionKey[]) => (key: PermissionKey) => keys.includes(key)
const TRAEGER = canOf('employees.view', 'employees.personal', 'employees.contractView', 'employees.sensitive')
const LEITUNG = canOf('employees.view', 'employees.personal')
const VIEW_ONLY = canOf('employees.view')

describe('Vorname and Nachname from the display name', () => {
  it('splits at the last space', () => {
    expect(splitName('Anna Maria Müller')).toEqual({ firstName: 'Anna Maria', lastName: 'Müller' })
    expect(splitName('Ben Albers')).toEqual({ firstName: 'Ben', lastName: 'Albers' })
  })

  it('takes a single word as the Nachname', () => {
    expect(splitName('Müller')).toEqual({ firstName: '', lastName: 'Müller' })
    expect(splitName('')).toEqual({ firstName: '', lastName: '' })
  })

  it('ignores spaces at the ends, doubled spaces, tabs and line breaks', () => {
    expect(splitName('  Anna   Maria  Müller  ')).toEqual({ firstName: 'Anna Maria', lastName: 'Müller' })
    expect(splitName('Anna\tMüller\n')).toEqual({ firstName: 'Anna', lastName: 'Müller' })
    expect(splitName('   Müller ')).toEqual({ firstName: '', lastName: 'Müller' })
  })
})

describe('Vorname and Nachname after a change of name', () => {
  const stored = { name: 'Anna Müller', firstName: 'Anna', lastName: 'Müller' }

  it('follows the new name while the parts are still the ones split from the old name', () => {
    expect(followedNameParts(stored, 'Anna Schmidt')).toEqual({ firstName: 'Anna', lastName: 'Schmidt' })
    // The personal block sent along with the stored parts (the Stammdaten form) does not stop it.
    expect(followedNameParts(stored, 'Anna Schmidt', { firstName: 'Anna', lastName: 'Müller' })).toEqual({ firstName: 'Anna', lastName: 'Schmidt' })
    expect(followedNameParts({ name: 'Müller', firstName: null, lastName: 'Müller' }, 'Anna Müller')).toEqual({ firstName: 'Anna', lastName: 'Müller' })
  })

  it('leaves parts changed by hand, parts typed with the change, deleted parts and an unchanged name', () => {
    expect(followedNameParts({ name: 'Hans von Berg', firstName: 'Hans', lastName: 'von Berg' }, 'Hans von Burg')).toBeUndefined()
    expect(followedNameParts(stored, 'Anna Schmidt', { lastName: 'Schmidt-Müller' })).toBeUndefined()
    // Deleted with the personal data after leaving: nothing comes back.
    expect(followedNameParts({ name: 'Anna Müller', firstName: null, lastName: null }, 'Anna Schmidt')).toBeUndefined()
    expect(followedNameParts(stored, ' Anna  Müller ')).toBeUndefined()
  })

  it('tells when the parts no longer fit the name', () => {
    expect(namePartsFit('Hans von Berg', 'Hans', 'von Berg')).toBe(true)
    expect(namePartsFit('Anna  Maria Müller', 'anna maria', 'Müller')).toBe(true)
    expect(namePartsFit('Anna Schmidt', 'Anna', 'Müller')).toBe(false)
    expect(namePartsFit('Annabell Müller', 'Anna', '')).toBe(false)
    expect(namePartsFit('Anna Müller', null, null)).toBe(true)
  })
})

describe('Geschlecht', () => {
  it('accepts weiblich, männlich, divers and keine Angabe only', () => {
    for (const value of ['female', 'male', 'diverse', null, undefined]) expect(genderError(value), String(value)).toBeNull()
    for (const value of ['f', 'weiblich', '', 'other', 1]) expect(genderError(value), String(value)).toBe('gender_invalid')
    expect(de.errors.gender_invalid).toBeTruthy()
  })

  it('goes with the personal block of the personnel file form („keine Angabe“ as null)', () => {
    const fields = { ...personalFieldsOf(undefined), firstName: ' Anna ', lastName: 'Müller', gender: 'diverse' as const }
    expect(personalInput(fields)).toMatchObject({ value: { firstName: 'Anna', lastName: 'Müller', gender: 'diverse' } })
    expect(personalInput({ ...fields, gender: NO_GENDER })).toMatchObject({ value: { gender: null } })
    expect(personalFieldsOf(undefined)).toMatchObject({ firstName: '', lastName: '', gender: NO_GENDER })
  })
})

describe('the column catalogue', () => {
  it('offers each viewer only the columns of the personnel file categories they may see', () => {
    const keys = (can: (key: PermissionKey) => boolean) => allowedColumns(can).map(def => def.key)
    expect(keys(TRAEGER)).toEqual(STAFF_LIST_COLUMNS.map(def => def.key))
    expect(keys(VIEW_ONLY)).toEqual(['name', 'shortName', 'birthday', 'group', 'facility', 'qualification', 'weeklyHours', 'leftOn'])
    expect(keys(LEITUNG)).not.toContain('job')
    expect(keys(LEITUNG)).not.toContain('nationality')
    expect(keys(LEITUNG)).toContain('gender')
    expect(columnPicker(LEITUNG).map(group => group.category)).toEqual(['view', 'personal'])
  })

  it('names the jobs and qualifications as the app does', () => {
    expect(STAFF_LIST_JOB_LABELS).toEqual(de.contract.jobs)
    expect(STAFF_LIST_QUALIFICATION_LABELS).toEqual(de.staffing.qualifications)
    expect(STAFF_LIST_COLUMNS.find(def => def.key === 'group')!.label).toBe('Gruppe')
    expect(STAFF_LIST_COLUMNS.find(def => def.key === 'phone')!.label).toBe('Telefon')
  })
})

describe('who is on a list', () => {
  const ids = (fields: Partial<StaffListDefinition>) => staffListMembers([ANNA, BEN, CARLA], definition(fields), TODAY).map(row => row.id)

  it('takes everyone current by default, the left ones only with „mit Ausgeschiedenen“', () => {
    expect(ids({})).toEqual([1, 2])
    expect(ids({ withLeft: true })).toEqual([1, 2, 3])
    // Leaving today or later is still current.
    expect(staffListMembers([{ ...CARLA, leftOn: TODAY }], definition(), TODAY)).toHaveLength(1)
  })

  it('takes only the groups chosen (0 = Springer) or the persons ticked', () => {
    expect(ids({ audience: 'groups', groupIds: [10] })).toEqual([1])
    expect(ids({ audience: 'groups', groupIds: [0] })).toEqual([2])
    expect(ids({ audience: 'groups', groupIds: [11] })).toEqual([])
    expect(ids({ audience: 'groups', groupIds: [11], withLeft: true })).toEqual([3])
    expect(ids({ audience: 'persons', employeeIds: [2, 3] })).toEqual([2])
    expect(ids({ audience: 'persons', employeeIds: [2, 3], withLeft: true })).toEqual([2, 3])
  })
})

describe('the table of a list', () => {
  it('fills the columns with today\'s data in the words of the personnel file', () => {
    const table = staffListTable([ANNA, BEN], definition({
      columns: ['firstName', 'lastName', 'birthDate', 'gender', 'group', 'job', 'employedSince', 'phone', 'weeklyHours', 'qualification', 'payGroup', 'disability'],
    }), TRAEGER, TODAY)
    expect(table.columns.map(column => column.label)).toEqual([
      'Vorname', 'Nachname', 'Geburtsdatum', 'Geschlecht', 'Gruppe', 'Beruf', 'Eintrittsdatum', 'Telefon', 'Wochenstunden',
      'Qualifikation', 'Entgeltgruppe und Stufe', 'Schwerbehinderung',
    ])
    // By Nachname: Albers before Müller.
    expect(table.rows).toEqual([
      { id: 2, left: false, cells: ['Ben', 'Albers', '', '', 'Springer', 'Hausmeister', '', '', '39', '', '', 'nein'] },
      {
        id: 1, left: false,
        cells: ['Anna Maria', 'Müller', '14.03.1988', 'weiblich', 'Igel', 'Erzieher/in', '01.03.2019', '+49 170 1234567', '19,5', 'Fachkraft', 'S 8a, Stufe 3', 'ja (GdB 50)'],
      },
    ])
  })

  it('never gives a viewer the values of a category they may not see, even when the saved list has the column', () => {
    const list = definition({ columns: ['name', 'nationality', 'disability', 'personnelNumber', 'job', 'employedSince', 'street', 'birthDate'] })
    const leitung = staffListTable([ANNA], list, LEITUNG, TODAY)
    expect(leitung.columns.map(column => [column.key, column.hidden])).toEqual([
      ['name', false], ['nationality', true], ['disability', true], ['personnelNumber', true], ['job', true], ['employedSince', true],
      ['street', false], ['birthDate', false],
    ])
    expect(leitung.rows[0]!.cells).toEqual(['Anna Maria Müller', HIDDEN_CELL, HIDDEN_CELL, HIDDEN_CELL, HIDDEN_CELL, HIDDEN_CELL, 'Lindenweg 4', '14.03.1988'])
    const text = JSON.stringify(leitung)
    for (const value of ['deutsch', 'GdB', '1042', 'Erzieher', '2019', '01.03.']) expect(text, value).not.toContain(value)
    // Without the personal data right: neither the address nor the birth date nor the name parts.
    const viewOnly = JSON.stringify(staffListTable([ANNA], definition({ columns: ['name', 'firstName', 'street', 'birthDate', 'gender', 'phone'] }), VIEW_ONLY, TODAY))
    for (const value of ['Lindenweg', '1988', 'weiblich', '1234567', 'Anna Maria"']) expect(viewOnly, value).not.toContain(value)
  })

  it('sorts by the first column the viewer sees, empty cells last, then by Nachname', () => {
    const first = staffListTable([ANNA, BEN, CARLA], definition({ columns: ['weeklyHours', 'name'], sort: 'firstColumn', withLeft: true }), VIEW_ONLY, TODAY)
    expect(first.rows.map(row => row.id)).toEqual([1, 2, 3])
    expect(first.rows.map(row => row.left)).toEqual([false, false, true])
    // A hidden first column does not sort: the next visible one does (here the name).
    const hiddenFirst = staffListTable([ANNA, BEN], definition({ columns: ['employedSince', 'name'], sort: 'firstColumn' }), VIEW_ONLY, TODAY)
    expect(hiddenFirst.rows.map(row => row.id)).toEqual([1, 2])
    // Without the personal right the Nachname is taken from the display name.
    expect(staffListTable([ANNA, BEN], definition({ columns: ['name'] }), VIEW_ONLY, TODAY).rows.map(row => row.id)).toEqual([2, 1])
  })

  it('writes the Excel file like the cash book\'s (semicolon CSV, BOM, formulas defused)', () => {
    const table = staffListTable([ANNA, BEN], definition({ columns: ['name', 'phone', 'nationality'] }), LEITUNG, TODAY)
    const csv = staffListCsv({ name: 'Betriebsarzt; intern', table, today: TODAY, by: 'Leitung Lena' })
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Liste;"Betriebsarzt; intern"', 'Stand;09.12.2026', 'Erstellt von;Leitung Lena', '', 'Name;Telefon;Staatsangehörigkeit',
      'Ben Albers;;—', 'Anna Maria Müller;\'+49 170 1234567;—', '',
    ])
    expect(staffListFileName('Betriebsarzt 2027', TODAY)).toBe('Liste-Betriebsarzt_2027-2026-12-09.csv')
  })

  it('defuses formulas in every cell, the list name and the name of who made it', () => {
    const evil = source({ id: 9, name: '=HYPERLINK("http://x")', street: '=HYPERLINK("http://x")', jobKey: 'other', jobOther: '@SUM(1)' })
    const table = staffListTable([evil], definition({ columns: ['name', 'street', 'job'] }), TRAEGER, TODAY)
    const lines = staffListCsv({ name: '-2+3', table, today: TODAY, by: '+Träger' }).slice(1).split('\r\n')
    expect(lines[0]).toBe('Liste;\'-2+3')
    expect(lines[2]).toBe('Erstellt von;\'+Träger')
    expect(lines[5]).toBe('"\'=HYPERLINK(""http://x"")";"\'=HYPERLINK(""http://x"")";\'@SUM(1)')
  })

  it('leaves the Gruppe empty in a facility without groups, „Springer“ only where groups exist', () => {
    const table = (groupName: string | null) => staffListTable([source({ id: 1, name: 'A B', groupName })], definition({ columns: ['group'] }), VIEW_ONLY, TODAY)
    expect(table('').rows[0]!.cells).toEqual([''])
    expect(table(null).rows[0]!.cells).toEqual(['Springer'])
  })
})

describe('the list editor', () => {
  const saved: StaffListDto = {
    id: 7, ...definition({ columns: ['name', 'nationality', 'phone'], audience: 'groups', groupIds: [10] }), updatedAt: '', updatedBy: '',
  }

  it('keeps columns the viewer may not see when editing, drops them in a copy', () => {
    expect(staffListFormOf(saved, LEITUNG).columns).toEqual(['name', 'nationality', 'phone'])
    expect(staffListFormOf(saved, LEITUNG, 'Kopie von Betriebsarzt')).toMatchObject({
      name: 'Kopie von Betriebsarzt', columns: ['name', 'phone'], audience: 'groups', groupIds: [10],
    })
    // A copy of a long name is cut to the 100 characters a name may have.
    expect(staffListFormOf({ ...saved, name: 'x'.repeat(100) }, LEITUNG, `Kopie von ${'x'.repeat(100)}`).name).toHaveLength(100)
  })

  it('ticks, moves and removes columns', () => {
    expect(toggleColumn(['name'], 'phone', true)).toEqual(['name', 'phone'])
    expect(toggleColumn(['name', 'phone'], 'phone', true)).toEqual(['name', 'phone'])
    expect(toggleColumn(['name', 'phone'], 'name', false)).toEqual(['phone'])
    expect(moveColumn(['name', 'phone', 'group'], 2, -1)).toEqual(['name', 'group', 'phone'])
    expect(moveColumn(['name', 'phone'], 0, -1)).toEqual(['name', 'phone'])
    expect(moveColumn(['name', 'phone'], 1, 1)).toEqual(['name', 'phone'])
  })

  it('sends only the choices of the chosen mode and needs a name, a column and a choice', () => {
    const form = { ...definition({ audience: 'all' }), name: ' Betriebsarzt ', groupIds: [10], employeeIds: [1] }
    expect(staffListBody(form)).toMatchObject({ name: 'Betriebsarzt', groupIds: [], employeeIds: [] })
    expect(staffListBody({ ...form, audience: 'persons' })).toMatchObject({ groupIds: [], employeeIds: [1] })
    expect(staffListFormValid(form)).toBe(true)
    expect(staffListFormValid({ ...form, name: ' ' })).toBe(false)
    expect(staffListFormValid({ ...form, columns: [] })).toBe(false)
    expect(staffListFormValid({ ...form, audience: 'groups', groupIds: [] })).toBe(false)
    expect(hiddenLabels(['Geschlecht', 'PLZ', 'Ort'])).toBe('Geschlecht, PLZ und Ort')
  })
})
