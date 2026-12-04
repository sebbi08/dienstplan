import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { notifications, signRequestRecipients, signRequests } from '../../server/db/schema'
import { createLeaveRequest, setLeaveModule } from '../../server/services/leaveRequests'
import { markNotificationsRead } from '../../server/services/notifications'
import { myOpenItems } from '../../server/services/openItems'
import type { SessionUser } from '../../shared/types/api'
import { addEmployee, addUser, createTestDb, makePlanner } from '../helpers/fixtures'

const TODAY = '2026-11-25'
const NOW = new Date('2026-11-25T09:00:00.000Z')

/**
 * „Offen für dich“ covers everything the phone's one number stands for (the menu button counts exactly this): besides
 * the own to-dos, unread messages about changed duties, the leave requests a planner decides, and for whoever sends
 * requests to sign the overdue ones of the facility.
 */
describe('„Offen für dich“: changed duties, leave to decide, overdue signatures', () => {
  let db: Db
  let tina: number
  let tinaUser: SessionUser
  let leitung: SessionUser

  beforeEach(() => {
    db = createTestDb()
    leitung = addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea Leitung'))
    tina = addEmployee(db, 'Tina Test')
    tinaUser = addUser(db, 'tina', 'observer', tina)
  })

  it('counts the unread messages about changed duties of the own employee until they are read', () => {
    const message = (employeeId: number) => db.insert(notifications).values({
      employeeId, year: 2026, month: 12, createdAt: NOW.toISOString(), changes: '[]',
    }).returning({ id: notifications.id }).get().id
    const first = message(tina)
    message(tina)
    message(leitung.employeeId!)
    expect(myOpenItems(db, tinaUser, TODAY).changes).toBe(2)
    markNotificationsRead(db, tina, [first], NOW)
    expect(myOpenItems(db, tinaUser, TODAY).changes).toBe(1)
  })

  it('counts the open leave requests a planner decides (never for anybody else)', () => {
    setLeaveModule(db, { enabled: true, plannerIds: [] })
    createLeaveRequest(db, tinaUser, { from: '2026-12-07', to: '2026-12-08', note: '' }, TODAY)
    expect(myOpenItems(db, tinaUser, TODAY).leaveToDecide).toBe(0)
    expect(myOpenItems(db, leitung, TODAY).leaveToDecide).toBe(0)
    const planner = makePlanner(db, leitung)
    expect(myOpenItems(db, planner, TODAY).leaveToDecide).toBe(1)
    // Switched off: nothing to decide.
    setLeaveModule(db, { enabled: false, plannerIds: [] })
    expect(myOpenItems(db, planner, TODAY).leaveToDecide).toBe(0)
  })

  it('counts the facility\'s overdue requests to sign for whoever sends them, not for the staff', () => {
    const request = (dueDate: string | null) => {
      const id = db.insert(signRequests).values({
        facilityId: 1, createdAt: NOW.toISOString(), title: 'Belehrung', sourceKind: 'template', fileSize: 1, fileSha256: 'x',
        targetFolder: 'required', dueDate,
      }).returning({ id: signRequests.id }).get().id
      db.insert(signRequestRecipients).values({ requestId: id, employeeId: tina }).run()
    }
    request('2026-11-01')
    request(null)
    expect(myOpenItems(db, leitung, TODAY).signOverdueAll).toBe(1)
    expect(myOpenItems(db, tinaUser, TODAY).signOverdueAll).toBe(0)
    // Tina's own request still counts for her as one to sign.
    expect(myOpenItems(db, tinaUser, TODAY)).toMatchObject({ sign: 2, signOverdue: 1 })
  })
})
