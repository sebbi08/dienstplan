import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { childContacts, children, employees } from '../../server/db/schema'
import { mayChangeRestricted, restrictedTarget } from '../../server/lib/restriction'
import { childrenOverview, getChild, listBirthdays, listChildren, updateChildHealth } from '../../server/services/children'
import { assertNotArchived, loadVisibleChild } from '../../server/services/childForms'
import { getEmployee } from '../../server/services/employees'
import { isRestricted, setChildRestriction, setEmployeeRestriction } from '../../server/services/restrictions'
import { ACCESS_ACTION_LABELS, accessActionGroup } from '../../shared/domain/accessLog'
import { dataExportColumnLabel } from '../../shared/domain/dataExport'
import { hiddenFromViewer } from '../../shared/domain/children'
import type { ChildHealthInput, SessionUser } from '../../shared/types/api'
import type { ChildActor } from '../../server/lib/childViewer'
import { addChild, addEmployee, addUser, asChildViewer, createTestDb, errorCode } from '../helpers/fixtures'

const TODAY = '2026-12-15'
const NOW = new Date('2026-12-15T09:00:00.000Z')
const HEALTH: ChildHealthInput = {
  measlesProof: null, measlesProofDate: null, infectionBriefingDate: null, allergies: '',
  pediatricianName: '', pediatricianPhone: '', medications: 'Asthmaspray',
}
const STAFF_VISIBILITY = { waitlist: true, futureContracts: true }

let db: Db
let traeger: SessionUser
let leitung: SessionUser
let childId: number
let employeeId: number

const viewer = (user: SessionUser, visibility: { waitlist: boolean; futureContracts: boolean } | null = null): ChildActor =>
  ({ ...asChildViewer(user), visibility })
const restrict = (reason = 'Richtigkeit wird geprüft') =>
  setChildRestriction(db, traeger, 1, childId, { restricted: true, reason }, TODAY)

beforeEach(() => {
  db = createTestDb()
  traeger = addUser(db, 'traeger', 'provider')
  leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea Leitung'))
  childId = addChild(db, 1, { lastName: 'Muster', firstName: 'Mia', entryDate: '2025-08-01' })
  employeeId = addEmployee(db, 'Tina Test')
})

describe('Sperrvermerk – setting and lifting', () => {
  it('is set by the Träger with a reason, the day and the name', () => {
    const result = restrict()
    expect(result.change).toBe('gesetzt')
    expect(result.restriction).toEqual({ on: TODAY, reason: 'Richtigkeit wird geprüft', by: 'traeger' })
    expect(isRestricted(db, 'child', childId)).toBe(true)
    expect(restrict('Rechtsansprüche').change).toBe('geändert')
    expect(db.select().from(children).where(eq(children.id, childId)).get()!.restrictedOn).toBe(TODAY)
    expect(setChildRestriction(db, traeger, 1, childId, { restricted: false, reason: '' }, '2026-12-20'))
      .toEqual({ restriction: null, change: 'aufgehoben' })
    expect(isRestricted(db, 'child', childId)).toBe(false)
  })

  it('needs a reason and the Träger', () => {
    expect(errorCode(() => restrict('   '))).toBe('restriction_reason_required')
    expect(errorCode(() => restrict('x'.repeat(501)))).toBe('restriction_reason_too_long')
    expect(errorCode(() => setChildRestriction(db, leitung, 1, childId, { restricted: true, reason: 'x' }, TODAY))).toBe('forbidden')
    expect(errorCode(() => setChildRestriction(db, traeger, 2, childId, { restricted: true, reason: 'x' }, TODAY))).toBe('child_not_found')
    expect(mayChangeRestricted(traeger.permissions)).toBe(true)
    expect(mayChangeRestricted(leitung.permissions)).toBe(false)
  })

  it('marks an employee the same way', () => {
    expect(setEmployeeRestriction(db, traeger, 1, employeeId, { restricted: true, reason: 'Prüfung' }, TODAY).change).toBe('gesetzt')
    expect(isRestricted(db, 'employee', employeeId)).toBe(true)
    expect(errorCode(() => setEmployeeRestriction(db, leitung, 1, employeeId, { restricted: false, reason: '' }, TODAY))).toBe('forbidden')
    expect(db.select().from(employees).where(eq(employees.id, employeeId)).get()).toMatchObject({ restrictedReason: 'Prüfung', restrictedBy: 'traeger' })
    const detail = getEmployee(db, 1, employeeId, TODAY, leitung.permissions)
    expect(detail.restriction).toEqual({ on: TODAY, reason: 'Prüfung', by: 'traeger' })
    expect(detail.canRestrict).toBe(false)
    expect(getEmployee(db, 1, employeeId, TODAY, traeger.permissions).canRestrict).toBe(true)
  })
})

describe('Sperrvermerk – read-only', () => {
  it('refuses every change of the record but the Träger\'s', () => {
    restrict()
    expect(errorCode(() => updateChildHealth(db, viewer(leitung), 1, childId, HEALTH, TODAY, NOW))).toBe('child_restricted')
    updateChildHealth(db, viewer(traeger), 1, childId, HEALTH, TODAY, NOW)
    expect(db.select().from(children).where(eq(children.id, childId)).get()!.medications).toBe('Asthmaspray')
  })

  it('keeps the Bögen and PDF observations read-only for the Leitung', () => {
    restrict()
    const leitungSees = loadVisibleChild(db, viewer(leitung), childId, NOW)
    expect(leitungSees.locked).toBe(true)
    expect(errorCode(() => assertNotArchived(leitungSees))).toBe('child_restricted')
    expect(loadVisibleChild(db, viewer(traeger), childId, NOW).locked).toBe(false)
  })

  it('shows the Leitung and the staff the record read-only with the banner', () => {
    restrict()
    const record = getChild(db, viewer(leitung), childId, TODAY, NOW)
    expect(record.restriction).toEqual({ on: TODAY, reason: 'Richtigkeit wird geprüft', by: 'traeger' })
    expect(record.canEdit).toBe(false)
    expect(record.canRestrict).toBe(false)
    const own = getChild(db, viewer(traeger), childId, TODAY, NOW)
    expect(own.canEdit).toBe(true)
    expect(own.canRestrict).toBe(true)
    // Staff and the tablet keep reading what supervision needs (contacts, pick-up persons, health); changes are refused.
    const staff = getChild(db, viewer(leitung, STAFF_VISIBILITY), childId, TODAY, NOW)
    expect(staff.restriction).toEqual({ on: TODAY, reason: 'Richtigkeit wird geprüft', by: 'traeger' })
    expect(staff.canEdit).toBe(false)
    expect(errorCode(() => updateChildHealth(db, viewer(leitung, STAFF_VISIBILITY), 1, childId, HEALTH, TODAY, NOW))).toBe('child_restricted')
  })

  it('keeps the child in the staff\'s list, overview with contacts and birthdays', () => {
    restrict()
    db.insert(childContacts).values({ childId, name: 'Mama Muster', relation: 'Mutter', phoneMobile: '0151 123', sortOrder: 0 }).run()
    expect(listChildren(db, 1, 'active', TODAY, null).map(item => item.id)).toEqual([childId])
    expect(listBirthdays(db, 1, TODAY, null).map(item => item.childId)).toEqual([childId])
    const overview = childrenOverview(db, viewer(leitung, STAFF_VISIBILITY), TODAY, NOW)
    expect(JSON.stringify(overview)).toContain('Mama Muster')
    expect(hiddenFromViewer({ admissionStatus: 'contract', entryDate: '2025-08-01', leftOn: null }, STAFF_VISIBILITY, TODAY)).toBe(false)
  })
})

describe('Sperrvermerk – the guard of the routes', () => {
  it('names the record of a changing request, never a read or the mark\'s own route', () => {
    expect(restrictedTarget('POST', '/api/children/12/leave')).toEqual({ kind: 'child', id: 12 })
    expect(restrictedTarget('PUT', '/api/children/12/master?x=1')).toEqual({ kind: 'child', id: 12 })
    expect(restrictedTarget('DELETE', '/api/children/12')).toEqual({ kind: 'child', id: 12 })
    expect(restrictedTarget('PUT', '/api/employees/7/contract')).toEqual({ kind: 'employee', id: 7 })
    expect(restrictedTarget('DELETE', '/api/employees/7')).toEqual({ kind: 'employee', id: 7 })
    expect(restrictedTarget('GET', '/api/children/12')).toBeNull()
    expect(restrictedTarget('HEAD', '/api/employees/7')).toBeNull()
    expect(restrictedTarget('PUT', '/api/children/12/restriction')).toBeNull()
    expect(restrictedTarget('PUT', '/api/employees/7/restriction')).toBeNull()
    // The PIN of an employee: she keeps stamping (time tracking goes on); a child has no such route.
    expect(restrictedTarget('POST', '/api/employees/7/pin/unlock')).toBeNull()
    expect(restrictedTarget('PUT', '/api/employees/7/pin')).toBeNull()
    expect(restrictedTarget('DELETE', '/api/employees/7/pin')).toBeNull()
    expect(restrictedTarget('POST', '/api/children/12/pin')).toEqual({ kind: 'child', id: 12 })
    // A child's accident report is a legal duty: written also with the mark (an employee's is refused).
    expect(restrictedTarget('POST', '/api/children/12/accidents')).toBeNull()
    expect(restrictedTarget('POST', '/api/employees/7/accidents')).toEqual({ kind: 'employee', id: 7 })
    expect(restrictedTarget('POST', '/api/children')).toBeNull()
    expect(restrictedTarget('POST', '/api/employees/closure-preview')).toBeNull()
  })

  it('logs the mark under the record and exports its columns in German', () => {
    expect(ACCESS_ACTION_LABELS['child.restrict']).toContain('Sperrvermerk')
    expect(accessActionGroup('child.restrict')).toBe('children')
    expect(accessActionGroup('employee.restrict')).toBe('employees')
    for (const table of ['children', 'employees']) {
      expect(dataExportColumnLabel(table, 'restrictedOn')).toBe('Verarbeitung eingeschränkt seit')
      expect(dataExportColumnLabel(table, 'restrictedReason')).toContain('Grund')
    }
  })
})
