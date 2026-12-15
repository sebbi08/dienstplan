import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  careTypes, childAttendanceChanges, childAttendanceDays, childAttendanceMeals, childAttendanceMonths, childAttendanceStays, childContacts,
  childPickupAnnouncements, children, closures,
} from '../../server/db/schema'
import type { ChildActor } from '../../server/lib/childViewer'
import { attendanceAnnouncementSchema, attendanceArriveSchema, attendanceDaySchema, attendanceLeaveSchema } from '../../server/schemas'
import { setTimeTrackingFrom } from '../../server/services/appSettings'
import {
  announcePickup, arrive, attendanceHistory, deleteStay, getAttendanceDay, getAttendanceMonth, getAttendanceSettings, leave,
  removeAnnouncement, setAbsence, setAttendanceSettings, setMonthRemark, updateDay, updateStay,
} from '../../server/services/childAttendance'
import { addContact } from '../../server/services/childContacts'
import { planGroupChange } from '../../server/services/childGroupChanges'
import { updateConsentQuestion } from '../../server/services/childConsents'
import { deleteChild, updateChildConsents } from '../../server/services/children'
import { setReadAccess } from '../../server/services/groupReadAccess'
import { addMeal, cancelMealVersion, changeMeal, listMeals, removeMeal } from '../../server/services/meals'
import { setTabletSettings } from '../../server/services/tabletSettings'
import { resolveChildViewer, unlockChildren } from '../../server/services/tabletUnlock'
import { setPin } from '../../server/services/terminal'
import { pickupLogValue, readPickupLogValue } from '../../shared/domain/childAttendance'
import type { AttendancePickupChoice, ChildContactInput, SessionUser } from '../../shared/types/api'
import {
  addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb, errorCode,
} from '../helpers/fixtures'
import { answers, questionId } from '../helpers/consents'

/** A moment in Berlin: summer time until the end of October, winter time in November to February. */
const berlin = (date: string, time: string) =>
  new Date(`${date}T${time}:00${['11', '12', '01', '02'].includes(date.slice(5, 7)) ? '+01:00' : '+02:00'}`)
const hm = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

const TODAY = '2026-10-14' // a Wednesday
const YESTERDAY = '2026-10-13'
const NOW = berlin(TODAY, '10:00')

/** The id of the facility's meal of that name today (facility 1 starts with Snack and Mittagessen). */
const mealIdOf = (db: Db, name: string, facilityId = 1) => listMeals(db, facilityId, NOW).current.find(meal => meal.name === name)!.mealId

const contact = (overrides: Partial<ChildContactInput> = {}): ChildContactInput => ({
  name: 'Anna Meier', relation: 'Mutter', phoneHome: '', phoneMobile: '0170 1', phoneWork: '', isGuardian: true,
  mayPickUp: true, emergencyRank: null, contactBan: false, contactBanNote: '', note: '', ...overrides,
})

describe('child attendance', () => {
  let db: Db
  let leitung: ChildActor
  let lena: number
  let mama: number
  let opa: number
  let papa: number

  beforeEach(() => {
    db = createTestDb()
    leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    lena = addChild(db, 1, { lastName: 'Meier', firstName: 'Lena', allergies: 'Nüsse', medications: 'Notfallspray' })
    mama = addContact(db, leitung, 1, lena, contact(), TODAY, NOW)
    opa = addContact(db, leitung, 1, lena, contact({ name: 'Opa Karl', relation: 'Opa', isGuardian: false, mayPickUp: false }), TODAY, NOW)
    papa = addContact(db, leitung, 1, lena, contact({
      name: 'Max Meier', relation: 'Vater', mayPickUp: false, contactBan: true, contactBanNote: 'Kein Umgang laut Gericht',
    }), TODAY, NOW)
  })

  const dayOf = (date = TODAY, now = NOW, viewer = leitung) => getAttendanceDay(db, viewer, date, now)
  const rowOf = (childId = lena, date = TODAY, now = NOW) => dayOf(date, now).children.find(child => child.childId === childId)!
  const arriveAt = (time: string, options: { childId?: number; date?: string; plannedPickup?: number | null; now?: Date } = {}) =>
    arrive(db, leitung, {
      childId: options.childId ?? lena, date: options.date ?? TODAY, time: hm(time),
      plannedPickup: options.plannedPickup === undefined ? hm('15:00') : options.plannedPickup,
    }, options.now ?? NOW)
  const leaveAt = (time: string, pickup: AttendancePickupChoice | null, options: { childId?: number; date?: string } = {}) =>
    leave(db, leitung, { childId: options.childId ?? lena, date: options.date ?? TODAY, time: hm(time), pickup }, NOW)
  const mamaPickup = (): AttendancePickupChoice => ({ kind: 'contact', id: mama })
  /** Sets the day attendance is recorded from, as Leitung does under Einstellungen → Anwesenheit. */
  const recordFrom = (attendanceSince: string | null, facilityId = 1) =>
    setAttendanceSettings(db, facilityId, { ...getAttendanceSettings(db, facilityId), attendanceSince })
  const since = (facilityId = 1) => getAttendanceSettings(db, facilityId).attendanceSince

  describe('arriving', () => {
    it('needs a planned pickup, refuses a second arrival while present, allows a second stay after leaving', () => {
      expect(errorCode(() => arriveAt('07:45', { plannedPickup: null }))).toBe('planned_pickup_required')
      expect(db.select().from(childAttendanceStays).all()).toEqual([])

      arriveAt('07:45')
      expect(rowOf()).toMatchObject({
        status: 'present', plannedPickup: hm('15:00'), stays: [{ arrived: hm('07:45'), left: null, pickedUpBy: null }],
      })
      expect(errorCode(() => arriveAt('08:00'))).toBe('already_present')

      leaveAt('10:00', mamaPickup())
      arriveAt('11:00', { plannedPickup: hm('16:00') })
      const row = rowOf()
      expect(row.status).toBe('present')
      expect(row.plannedPickup).toBe(hm('16:00'))
      expect(row.stays.map(stay => [stay.arrived, stay.left, stay.pickedUpBy]))
        .toEqual([[hm('07:45'), hm('10:00'), 'Anna Meier'], [hm('11:00'), null, null]])
      leaveAt('12:00', mamaPickup())
      expect(rowOf().status).toBe('gone')
    })
  })

  it('answers a missing planned pickup or pickup person with its own hint, not a generic error', () => {
    const arriveBody = attendanceArriveSchema.parse({ childId: lena, date: TODAY, time: hm('08:00') })
    expect(errorCode(() => arrive(db, leitung, arriveBody, NOW))).toBe('planned_pickup_required')
    arriveAt('08:00')
    const leaveBody = attendanceLeaveSchema.parse({ childId: lena, date: TODAY, time: hm('15:00') })
    expect(errorCode(() => leave(db, leitung, leaveBody, NOW))).toBe('pickup_person_required')
    // Sent as null, the same.
    expect(errorCode(() => leave(db, leitung, attendanceLeaveSchema.parse({ ...leaveBody, pickup: null }), NOW))).toBe('pickup_person_required')
  })

  describe('a later day', () => {
    const TOMORROW = '2026-10-15'

    it('cannot be stamped in or out or get stay times; absences and announcements ahead are fine', () => {
      expect(errorCode(() => arriveAt('08:00', { date: TOMORROW }))).toBe('attendance_future')
      expect(errorCode(() => leaveAt('15:00', mamaPickup(), { date: TOMORROW }))).toBe('attendance_future')
      expect(db.select().from(childAttendanceStays).all()).toEqual([])

      // A stay of a later day (as it could be stored before this rule) cannot be corrected.
      const dayId = db.insert(childAttendanceDays).values({ childId: lena, date: TOMORROW }).returning().get().id
      const stayId = db.insert(childAttendanceStays).values({ dayId, arrived: hm('08:00') }).returning().get().id
      expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('08:00'), left: hm('15:00'), pickup: mamaPickup() }, NOW)))
        .toBe('attendance_future')
      deleteStay(db, leitung, stayId, NOW)

      expect(setAbsence(db, leitung, { childId: lena, from: TOMORROW, to: TOMORROW, kind: 'vacation' }, NOW)).toBe(1)
      announcePickup(db, leitung, { childId: lena, date: TOMORROW, name: 'Oma Erika', announcedBy: '' }, NOW)
      expect(rowOf(lena, TOMORROW)).toMatchObject({ status: 'vacation', announcements: [expect.objectContaining({ name: 'Oma Erika' })] })
    })

    it('is the next day in Berlin, also late in the evening', () => {
      const lateEvening = berlin(TODAY, '23:30')
      expect(errorCode(() => arriveAt('08:00', { date: TOMORROW, now: lateEvening }))).toBe('attendance_future')
      arriveAt('23:30', { now: lateEvening })
      const afterMidnight = berlin(TOMORROW, '00:10') // 22:10 UTC on the 14th, but the 15th in Berlin
      arriveAt('00:10', { date: TOMORROW, now: afterMidnight })
      expect(rowOf(lena, TOMORROW, afterMidnight).status).toBe('present')
    })
  })

  describe('leaving', () => {
    it('only with a person who may pick the child up', () => {
      expect(errorCode(() => leaveAt('09:00', mamaPickup()))).toBe('not_present')
      arriveAt('08:00')

      // Without "darf abholen", with a contact ban (even if the flag were set), or a contact of another child.
      expect(errorCode(() => leaveAt('15:00', { kind: 'contact', id: opa }))).toBe('pickup_person_invalid')
      db.update(childContacts).set({ mayPickUp: true }).where(eq(childContacts.id, papa)).run()
      expect(errorCode(() => leaveAt('15:00', { kind: 'contact', id: papa }))).toBe('pickup_person_invalid')
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      const benMama = addContact(db, leitung, 1, ben, contact({ name: 'Bea Bauer' }), TODAY, NOW)
      expect(errorCode(() => leaveAt('15:00', { kind: 'contact', id: benMama }))).toBe('pickup_person_invalid')
      expect(errorCode(() => leaveAt('15:00', { kind: 'contact', id: 9999 }))).toBe('pickup_person_invalid')

      // An announcement counts only on its day and for its child.
      const yesterdays = announcePickup(db, leitung, { childId: lena, date: YESTERDAY, name: 'Tante Uta', announcedBy: '' }, NOW)
      expect(errorCode(() => leaveAt('15:00', { kind: 'announcement', id: yesterdays }))).toBe('pickup_person_invalid')
      const bensToday = announcePickup(db, leitung, { childId: ben, date: TODAY, name: 'Onkel Udo', announcedBy: '' }, NOW)
      expect(errorCode(() => leaveAt('15:00', { kind: 'announcement', id: bensToday }))).toBe('pickup_person_invalid')

      expect(errorCode(() => leaveAt('15:00', null))).toBe('pickup_person_required')
      expect(errorCode(() => leaveAt('07:59', mamaPickup()))).toBe('leave_before_arrival')
      // Nothing of that was stored.
      expect(rowOf().stays).toEqual([expect.objectContaining({ left: null, pickedUpBy: null })])

      leaveAt('15:10', mamaPickup())
      expect(rowOf().stays).toEqual([expect.objectContaining({ arrived: hm('08:00'), left: hm('15:10'), pickedUpBy: 'Anna Meier' })])
      expect(db.select().from(childAttendanceStays).get()!.pickedUpContactId).toBe(mama)
    })

    it('with a person announced for today', () => {
      const oma = announcePickup(db, leitung, { childId: lena, date: TODAY, name: '  Oma Erika ', announcedBy: 'Mama, telefonisch' }, NOW)
      expect(rowOf().announcements).toEqual([{ id: oma, name: 'Oma Erika', announcedBy: 'Mama, telefonisch' }])
      arriveAt('08:00')
      leaveAt('14:00', { kind: 'announcement', id: oma })
      expect(rowOf().stays[0]).toMatchObject({ left: hm('14:00'), pickedUpBy: 'Oma Erika' })
      expect(db.select().from(childAttendanceStays).get()!.pickedUpContactId).toBeNull()
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: '  ', announcedBy: '' }, NOW)))
        .toBe('name_required')
    })

    it('with a person who is not registered, typed by hand and marked as such', () => {
      arriveAt('08:00')
      expect(errorCode(() => leaveAt('15:00', { kind: 'other', name: '   ' }))).toBe('pickup_person_required')
      // Never under the name of a contact with a contact ban, in whatever spelling.
      expect(errorCode(() => leaveAt('15:00', { kind: 'other', name: ' max  MEIER', confirmedWith: 'Mama' }))).toBe('pickup_person_invalid')
      expect(rowOf().status).toBe('present')

      leaveAt('15:00', { kind: 'other', name: '  Tante Uta ', confirmedWith: ' Mama, telefonisch ' })
      expect(rowOf()).toMatchObject({
        status: 'gone',
        stays: [{ left: hm('15:00'), pickedUpBy: 'Tante Uta', pickedUpOther: true, pickedUpConfirmedWith: 'Mama, telefonisch' }],
      })
      expect(db.select().from(childAttendanceStays).get()!.pickedUpContactId).toBeNull()
      // One history row for the person, marked as typed by hand, with the "Rücksprache mit".
      expect(attendanceHistory(db, leitung, lena, TODAY).slice(0, 2).map(entry => [entry.field, entry.before, entry.after]).reverse()).toEqual([
        ['left', '', '15:00'],
        ['pickedUpBy', '', pickupLogValue({ name: 'Tante Uta', other: true, confirmedWith: 'Mama, telefonisch' })],
      ])

      // Without "Rücksprache mit" fine too; a registered person carries no marker.
      arriveAt('15:30')
      leaveAt('16:00', { kind: 'other', name: 'Nachbarin Rosa' })
      arriveAt('16:30')
      leaveAt('17:00', mamaPickup())
      expect(rowOf().stays.slice(1)).toEqual([
        expect.objectContaining({ pickedUpBy: 'Nachbarin Rosa', pickedUpOther: true, pickedUpConfirmedWith: '' }),
        expect.objectContaining({ pickedUpBy: 'Anna Meier', pickedUpOther: false, pickedUpConfirmedWith: '' }),
      ])
      expect(attendanceLeaveSchema.parse({ childId: lena, date: TODAY, time: 900, pickup: { kind: 'other', name: 'Rosa' } }).pickup)
        .toEqual({ kind: 'other', name: 'Rosa' })
    })

    it('offers exactly the allowed contacts and today\'s announcements, never a person with a contact ban', () => {
      announcePickup(db, leitung, { childId: lena, date: YESTERDAY, name: 'Tante Uta', announcedBy: '' }, NOW)
      const oma = announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Oma Erika', announcedBy: '' }, NOW)
      // Even with the flag set behind the service's back, the banned person is not offered.
      db.update(childContacts).set({ mayPickUp: true }).where(eq(childContacts.id, papa)).run()
      const row = rowOf()
      expect(row.pickupOptions).toEqual([
        { kind: 'contact', id: mama, name: 'Anna Meier', relation: 'Mutter', announced: false },
        { kind: 'announcement', id: oma, name: 'Oma Erika', relation: '', announced: true },
      ])
      expect(row.hasContactBan).toBe(true)
      expect(row.contactBanNotes).toEqual(['Kein Umgang laut Gericht'])
      // The ban stays out of the info column.
      expect(row.allergies).toBe('Nüsse')
      expect(row.medications).toBe('Notfallspray')
      expect(row.note).toBe('')

      // The banned person cannot come in as an announced person under their name either.
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: ' max  MEIER', announcedBy: '' }, NOW)))
        .toBe('pickup_person_invalid')
      const dayId = db.select().from(childAttendanceDays).where(eq(childAttendanceDays.date, TODAY)).get()!.id
      const sneaked = db.insert(childPickupAnnouncements).values({ dayId, name: 'Max Meier' }).returning().get().id
      expect(rowOf().pickupOptions.map(option => option.id)).not.toContain(sneaked)
      arriveAt('08:00')
      expect(errorCode(() => leaveAt('12:00', { kind: 'announcement', id: sneaked }))).toBe('pickup_person_invalid')

      removeAnnouncement(db, leitung, oma, NOW)
      expect(rowOf().pickupOptions).toEqual([{ kind: 'contact', id: mama, name: 'Anna Meier', relation: 'Mutter', announced: false }])
      expect(errorCode(() => removeAnnouncement(db, leitung, oma, NOW))).toBe('announcement_not_found')
    })

    it('announces a contact allowed to pick up from the list, under the contact\'s name, and offers them once in "Geht"', () => {
      const oma = addContact(db, leitung, 1, lena, contact({ name: 'Oma Erika', relation: 'Großmutter', isGuardian: false }), TODAY, NOW)
      // The list: the contacts with "darf abholen" with their relation – not Opa Karl (no right), never Max Meier (ban).
      expect(rowOf().pickupOptions.filter(option => option.kind === 'contact')).toEqual([
        { kind: 'contact', id: mama, name: 'Anna Meier', relation: 'Mutter', announced: false },
        { kind: 'contact', id: oma, name: 'Oma Erika', relation: 'Großmutter', announced: false },
      ])

      const body = attendanceAnnouncementSchema.parse({ childId: lena, date: TODAY, contactId: oma, announcedBy: ' Mama ' })
      const id = announcePickup(db, leitung, { ...body, name: 'wird ignoriert' }, NOW)
      // The announcement keeps the name only; "Geht" offers Oma Erika once, as the contact, marked as announced.
      expect(db.select().from(childPickupAnnouncements).where(eq(childPickupAnnouncements.id, id)).get())
        .toMatchObject({ name: 'Oma Erika', announcedBy: 'Mama' })
      const row = rowOf()
      expect(row.announcements).toEqual([{ id, name: 'Oma Erika', announcedBy: 'Mama' }])
      expect(row.pickupOptions).toEqual([
        { kind: 'contact', id: mama, name: 'Anna Meier', relation: 'Mutter', announced: false },
        { kind: 'contact', id: oma, name: 'Oma Erika', relation: 'Großmutter', announced: true },
      ])
      expect(attendanceHistory(db, leitung, lena, TODAY)[0]).toMatchObject({ field: 'announcement', before: '', after: 'Oma Erika (Mama)' })
      // Picked in "Geht", the stay keeps the contact itself.
      arriveAt('08:00')
      leaveAt('14:00', { kind: 'contact', id: oma })
      expect(db.select().from(childAttendanceStays).get()!).toMatchObject({ pickedUpBy: 'Oma Erika', pickedUpContactId: oma })
    })

    it('refuses to announce from the list anybody but a contact of this child allowed to pick up', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      const benMama = addContact(db, leitung, 1, ben, contact({ name: 'Bea Bauer' }), TODAY, NOW)
      const announce = (contactId: number) =>
        announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Tante Uta', announcedBy: '', contactId }, NOW)
      // Without "darf abholen", a contact of another child, an unknown id.
      for (const id of [opa, benMama, 9999]) expect(errorCode(() => announce(id)), String(id)).toBe('pickup_person_invalid')
      // A contact ban wins over "darf abholen", even with the flag set behind the service's back.
      db.update(childContacts).set({ mayPickUp: true }).where(eq(childContacts.id, papa)).run()
      expect(errorCode(() => announce(papa))).toBe('pickup_person_invalid')
      expect(rowOf().pickupOptions.map(option => option.id)).toEqual([mama])
      // Typed by hand the banned person is refused as well, in whatever spelling.
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'MAX meier ', announcedBy: '' }, NOW)))
        .toBe('pickup_person_invalid')
      // Nothing was stored or logged.
      expect(db.select().from(childPickupAnnouncements).all()).toEqual([])
      expect(db.select().from(childAttendanceChanges).all()).toEqual([])
      // Neither a choice nor a name: the name is missing.
      expect(errorCode(() => announcePickup(db, leitung, attendanceAnnouncementSchema.parse({ childId: lena, date: TODAY }), NOW)))
        .toBe('name_required')
    })

    it('lets a contact without "darf abholen" be announced by name (the dialog shows the hint for the names listed)', () => {
      // The hint's condition: the typed name is one of these (Max Meier with his ban is never among them).
      expect(rowOf().noPickupContacts).toEqual(['Opa Karl'])
      const id = announcePickup(db, leitung, { childId: lena, date: TODAY, name: ' Opa Karl', announcedBy: 'Mama' }, NOW)
      expect(rowOf().pickupOptions).toEqual([
        { kind: 'contact', id: mama, name: 'Anna Meier', relation: 'Mutter', announced: false },
        { kind: 'announcement', id, name: 'Opa Karl', relation: '', announced: true },
      ])
    })

    it('refuses to announce the same person twice for a day, chosen or typed, but not on another day or for another child', () => {
      const first = announcePickup(db, leitung, { childId: lena, date: TODAY, name: '', announcedBy: 'Mama', contactId: mama }, NOW)
      const logged = db.select().from(childAttendanceChanges).all().length
      // Again from the list, or typed in another spelling.
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: '', announcedBy: '', contactId: mama }, NOW)))
        .toBe('pickup_already_announced')
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: ' anna  MEIER', announcedBy: 'Papa' }, NOW)))
        .toBe('pickup_already_announced')
      const tante = announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Tante Uta', announcedBy: '' }, NOW)
      expect(errorCode(() => announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'tante uta ', announcedBy: '' }, NOW)))
        .toBe('pickup_already_announced')
      expect(rowOf().announcements.map(entry => entry.id)).toEqual([first, tante])
      expect(db.select().from(childAttendanceChanges).all()).toHaveLength(logged + 1)
      // Another day, another child, or after removing it: fine.
      announcePickup(db, leitung, { childId: lena, date: YESTERDAY, name: 'Anna Meier', announcedBy: '' }, NOW)
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      announcePickup(db, leitung, { childId: ben, date: TODAY, name: 'Tante Uta', announcedBy: '' }, NOW)
      removeAnnouncement(db, leitung, tante, NOW)
      announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Tante Uta', announcedBy: 'Oma' }, NOW)
      expect(rowOf().announcements.map(entry => entry.name)).toEqual(['Anna Meier', 'Tante Uta'])
    })

    it('suggests the end of the care type and offers the contacts without a ban as brought-by', () => {
      expect(rowOf().careEnd).toBeNull()
      const care = db.insert(careTypes).values({ facilityId: 1, name: 'Ganztag', start: hm('07:00'), end: hm('16:30') }).returning().get().id
      db.update(children).set({ careTypeId: care }).where(eq(children.id, lena)).run()
      const row = rowOf()
      expect(row.careEnd).toBe(hm('16:30'))
      expect(row.bringOptions).toEqual(['Anna Meier', 'Opa Karl'])
    })
  })

  describe('absences', () => {
    it('go only to care days without a stay; a later arrival replaces the absence of that day', () => {
      // Monday 21 to Sunday 27 December 2026: 24th a closure day, 25th and 26th public holidays, the weekend.
      db.insert(closures).values({ facilityId: 1, startDate: '2026-12-24', endDate: '2026-12-24', label: 'Heiligabend', mode: 'closure_day' }).run()
      recordFrom('2026-12-01')
      const tuesday = berlin('2026-12-22', '09:00')
      arriveAt('08:00', { date: '2026-12-22', now: tuesday })

      expect(setAbsence(db, leitung, { childId: lena, from: '2026-12-21', to: '2026-12-27', kind: 'vacation' }, tuesday)).toBe(2)
      const status = (date: string, now = tuesday) => rowOf(lena, date, now).status
      expect(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-27'].map(date => status(date)))
        .toEqual(['vacation', 'present', 'vacation', 'not_yet', 'not_yet', 'not_yet'])
      expect(['2026-12-21', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'].map(date => dayOf(date, tuesday).isCareDay))
        .toEqual([true, false, false, false, false])
      // The same again changes nothing.
      expect(setAbsence(db, leitung, { childId: lena, from: '2026-12-21', to: '2026-12-27', kind: 'vacation' }, tuesday)).toBe(0)

      const wednesday = berlin('2026-12-23', '08:00')
      arriveAt('08:00', { date: '2026-12-23', now: wednesday })
      expect(rowOf(lena, '2026-12-23', wednesday)).toMatchObject({ status: 'present', absence: null })

      expect(setAbsence(db, leitung, { childId: lena, from: '2026-12-21', to: '2026-12-27', kind: null }, wednesday)).toBe(1)
      // A past care day without anything entered is unexcused.
      expect(status('2026-12-21', wednesday)).toBe('unexcused')
      expect(errorCode(() => setAbsence(db, leitung, { childId: lena, from: '2026-12-27', to: '2026-12-21', kind: 'sick' }, wednesday)))
        .toBe('invalid_range')
    })

    it('take a planned range ahead with its own start („Von“), only on care days, and at most 366 days', () => {
      recordFrom('2026-10-01')
      // Entered today (14 October 2026) for Tuesday 20 to Saturday 31 July 2027: the weekends are left out.
      expect(setAbsence(db, leitung, { childId: lena, from: '2027-07-20', to: '2027-07-31', kind: 'vacation' }, NOW)).toBe(9)
      expect(rowOf(lena, '2027-07-19', NOW).absence).toBeNull()
      expect(['2027-07-20', '2027-07-23', '2027-07-24', '2027-07-30'].map(date => rowOf(lena, date, NOW).absence))
        .toEqual(['vacation', 'vacation', null, 'vacation'])
      // Today's list is untouched: the range starts later.
      expect(rowOf(lena, TODAY, NOW).absence).toBeNull()
      // The same entry again changes nothing; a different kind replaces it.
      expect(setAbsence(db, leitung, { childId: lena, from: '2027-07-20', to: '2027-07-31', kind: 'vacation' }, NOW)).toBe(0)
      expect(setAbsence(db, leitung, { childId: lena, from: '2027-07-26', to: '2027-07-27', kind: 'sick' }, NOW)).toBe(2)
      // „Bis“ before „Von“ and a range longer than 366 days are refused, nothing is entered.
      expect(errorCode(() => setAbsence(db, leitung, { childId: lena, from: '2027-07-31', to: '2027-07-20', kind: 'sick' }, NOW)))
        .toBe('invalid_range')
      expect(errorCode(() => setAbsence(db, leitung, { childId: lena, from: '2026-11-02', to: '2027-11-03', kind: 'sick' }, NOW)))
        .toBe('invalid_range')
      expect(rowOf(lena, '2026-11-02', NOW).absence).toBeNull()
      expect(setAbsence(db, leitung, { childId: lena, from: '2026-11-02', to: '2027-11-02', kind: 'excused' }, NOW)).toBeGreaterThan(200)
    })
  })

  it('shows yesterday\'s open stay on today\'s list; yesterday counts as present, today\'s arrival works', () => {
    arriveAt('08:00', { date: YESTERDAY })
    // An open stay older than 14 days is not reported any more.
    arriveAt('08:00', { date: '2026-09-29' })
    expect(dayOf().openStays).toEqual([{ date: YESTERDAY, childId: lena, name: 'Meier, Lena' }])
    expect(rowOf(lena, YESTERDAY)).toMatchObject({ status: 'present', pickupOverdue: false })
    arriveAt('08:10')
    expect(rowOf()).toMatchObject({ status: 'present', stays: [expect.objectContaining({ arrived: hm('08:10') })] })
  })

  it('does not report an open stay of the facility the child came from', () => {
    const nina = addChild(db, 1, { lastName: 'Neu', firstName: 'Nina' })
    db.update(children).set({ facilitySince: '2026-10-12' }).where(eq(children.id, nina)).run()
    // Left open in the old facility before the move; the stay stays with the child.
    const oldDay = db.insert(childAttendanceDays).values({ childId: nina, date: '2026-10-09' }).returning().get().id
    db.insert(childAttendanceStays).values({ dayId: oldDay, arrived: hm('08:00') }).run()
    expect(dayOf().openStays).toEqual([])
    arriveAt('08:00', { childId: nina, date: '2026-10-12' })
    expect(dayOf().openStays).toEqual([{ date: '2026-10-12', childId: nina, name: 'Neu, Nina' }])
  })

  describe('meals', () => {
    const TOMORROW = '2026-10-15'
    let snack: number
    let lunch: number

    beforeEach(() => {
      snack = mealIdOf(db, 'Snack')
      lunch = mealIdOf(db, 'Mittagessen')
    })

    const tick = (childId: number, meals: Record<number, boolean | null>, date = TODAY, viewer: ChildActor = leitung) =>
      updateDay(db, viewer, { childId, date, meals }, NOW)
    const ticksOf = (childId: number) => db.select({ mealId: childAttendanceMeals.mealId, value: childAttendanceMeals.value })
      .from(childAttendanceMeals).innerJoin(childAttendanceDays, eq(childAttendanceDays.id, childAttendanceMeals.dayId))
      .where(eq(childAttendanceDays.childId, childId)).all()
    const auto = (counted: boolean) => ({ counted, manual: false })
    const byHand = (counted: boolean) => ({ counted, manual: true })

    it('counts every meal of the day at its time, automatically and by hand, and the totals of the day', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      const cleo = addChild(db, 1, { lastName: 'Christ', firstName: 'Cleo' })
      const dora = addChild(db, 1, { lastName: 'Dorn', firstName: 'Dora' })
      addChild(db, 1, { lastName: 'Ernst', firstName: 'Emil' })
      arriveAt('09:00', { plannedPickup: hm('13:00') }) // snack and lunch
      arriveAt('10:00', { childId: ben, plannedPickup: hm('15:00') }) // lunch only
      arriveAt('08:00', { childId: cleo, plannedPickup: hm('11:30') }) // snack only
      setAbsence(db, leitung, { childId: dora, from: TODAY, to: TODAY, kind: 'sick' }, NOW)

      expect(dayOf()).toMatchObject({
        recordBroughtBy: false,
        meals: [{ mealId: snack, name: 'Snack', time: hm('09:30') }, { mealId: lunch, name: 'Mittagessen', time: hm('12:00') }],
      })
      const meals = () => Object.fromEntries(dayOf().children.map(child => [child.name, child.meals]))
      expect(meals()).toEqual({
        'Bauer, Ben': { [snack]: auto(false), [lunch]: auto(true) },
        'Christ, Cleo': { [snack]: auto(true), [lunch]: auto(false) },
        'Dorn, Dora': { [snack]: auto(false), [lunch]: auto(false) },
        'Ernst, Emil': { [snack]: auto(false), [lunch]: auto(false) },
        'Meier, Lena': { [snack]: auto(true), [lunch]: auto(true) },
      })
      expect(dayOf().counts).toEqual({ present: 3, gone: 0, absent: 1, notYet: 1, meals: { [snack]: 2, [lunch]: 2 } })
      expect(rowOf().insectRepellent).toBeNull()

      tick(ben, { [snack]: true })
      tick(lena, { [lunch]: false })
      expect(rowOf(ben).meals).toEqual({ [snack]: byHand(true), [lunch]: auto(true) })
      expect(rowOf(lena).meals).toEqual({ [snack]: auto(true), [lunch]: byHand(false) })
      expect(dayOf().counts.meals).toEqual({ [snack]: 3, [lunch]: 1 })

      // Back to automatic: the tick is gone, not stored as "automatic".
      tick(ben, { [snack]: null })
      expect(rowOf(ben).meals[snack]).toEqual(auto(false))
      expect(ticksOf(ben)).toEqual([])
      // Several meals at once; a meal left out keeps its tick.
      tick(lena, { [snack]: false, [lunch]: true })
      expect(rowOf(lena).meals).toEqual({ [snack]: byHand(false), [lunch]: byHand(true) })
      tick(lena, { [snack]: null })
      expect(rowOf(lena).meals).toEqual({ [snack]: auto(true), [lunch]: byHand(true) })
      expect(ticksOf(lena)).toEqual([{ mealId: lunch, value: true }])

      leaveAt('11:00', { kind: 'contact', id: addContact(db, leitung, 1, cleo, contact({ name: 'Carla Christ' }), TODAY, NOW) }, { childId: cleo })
      expect(dayOf().counts).toMatchObject({ present: 2, gone: 1, absent: 1, notYet: 1 })

      // 15 minutes after the planned pickup (13:00) a child still here is overdue.
      expect(rowOf(lena, TODAY, berlin(TODAY, '13:14')).pickupOverdue).toBe(false)
      expect(rowOf(lena, TODAY, berlin(TODAY, '13:15')).pickupOverdue).toBe(true)
    })

    it('shows the insect repellent consent of the record: open, yes or no, also hidden', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      const cleo = addChild(db, 1, { lastName: 'Christ', firstName: 'Cleo' })
      updateChildConsents(db, leitung, 1, ben, answers(db, 1, { insectRepellent: true }), TODAY, NOW)
      updateChildConsents(db, leitung, 1, cleo, answers(db, 1, { insectRepellent: false, mayApplySunscreen: true }), TODAY, NOW)
      expect(rowOf(lena).insectRepellent).toBeNull()
      expect(rowOf(ben).insectRepellent).toBe(true)
      expect(rowOf(cleo).insectRepellent).toBe(false)
      // The facility hides the question (its text is fixed once answered): its „nein“ still shows (found by its key).
      updateConsentQuestion(db, 1, questionId(db, 1, 'insectRepellent'), { text: 'Darf mit Insektenschutz eingesprüht werden', short: 'Mücken', area: 'Gesundheit', hidden: true })
      expect(rowOf(cleo).insectRepellent).toBe(false)
    })

    it('counts yesterday with the meals of yesterday after a change from today on, with its ticks', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      arriveAt('09:45', { date: YESTERDAY, plannedPickup: hm('12:30') })
      arriveAt('08:00', { childId: ben, date: YESTERDAY, plannedPickup: hm('15:00') })
      tick(ben, { [lunch]: false }, YESTERDAY)
      changeMeal(db, 1, snack, { name: 'Obstpause', time: hm('10:00'), validFrom: TODAY }, NOW)

      // Yesterday: Snack at 9:30, Lena came at 9:45; Ben's lunch stays ticked off by hand.
      expect(dayOf(YESTERDAY).meals).toEqual([
        { mealId: snack, name: 'Snack', time: hm('09:30') }, { mealId: lunch, name: 'Mittagessen', time: hm('12:00') },
      ])
      expect(rowOf(lena, YESTERDAY).meals).toEqual({ [snack]: auto(false), [lunch]: auto(true) })
      expect(rowOf(ben, YESTERDAY).meals).toEqual({ [snack]: auto(true), [lunch]: byHand(false) })
      expect(dayOf(YESTERDAY).counts.meals).toEqual({ [snack]: 1, [lunch]: 1 })

      // Today: Obstpause at 10:00, so Lena coming at 9:45 counts.
      arriveAt('09:45', { plannedPickup: hm('12:30') })
      expect(dayOf().meals).toEqual([
        { mealId: snack, name: 'Obstpause', time: hm('10:00') }, { mealId: lunch, name: 'Mittagessen', time: hm('12:00') },
      ])
      expect(rowOf(lena).meals).toEqual({ [snack]: auto(true), [lunch]: auto(true) })

      // The history names the meal as it was called on the day.
      tick(lena, { [snack]: true }, YESTERDAY)
      tick(lena, { [snack]: false })
      expect(attendanceHistory(db, leitung, lena, YESTERDAY)[0]).toMatchObject({ field: 'meal:Snack', before: '', after: 'true' })
      expect(attendanceHistory(db, leitung, lena, TODAY)[0]).toMatchObject({ field: 'meal:Obstpause', before: '', after: 'false' })
    })

    it('taking back a removal of today brings back today\'s ticks of the meal', () => {
      tick(lena, { [snack]: false, [lunch]: true })
      removeMeal(db, 1, snack, TODAY, NOW)
      expect(rowOf().meals).toEqual({ [lunch]: byHand(true) })

      const removal = listMeals(db, 1, NOW).planned.find(entry => entry.mealId === snack && entry.removed)!
      expect(removal.validFrom).toBe(TODAY)
      cancelMealVersion(db, 1, removal.versionId, NOW)
      expect(dayOf().meals.map(meal => meal.name)).toEqual(['Snack', 'Mittagessen'])
      expect(rowOf().meals).toEqual({ [snack]: byHand(false), [lunch]: byHand(true) })
    })

    it('keeps a meal removed from today on with its ticks on yesterday, and refuses a tick for a meal not on the day', () => {
      tick(lena, { [snack]: true }, YESTERDAY)
      removeMeal(db, 1, snack, TODAY, NOW)

      expect(dayOf(YESTERDAY).meals.map(meal => meal.name)).toEqual(['Snack', 'Mittagessen'])
      expect(rowOf(lena, YESTERDAY).meals).toEqual({ [snack]: byHand(true), [lunch]: auto(false) })
      expect(dayOf(YESTERDAY).counts.meals).toEqual({ [snack]: 1, [lunch]: 0 })
      // Yesterday's tick can still be handed back to the automatic.
      expect(errorCode(() => tick(lena, { [snack]: null }, YESTERDAY))).toBeNull()
      expect(rowOf(lena, YESTERDAY).meals[snack]).toEqual(auto(false))

      expect(dayOf().meals).toEqual([{ mealId: lunch, name: 'Mittagessen', time: hm('12:00') }])
      expect(rowOf().meals).toEqual({ [lunch]: auto(false) })
      expect(dayOf().counts.meals).toEqual({ [lunch]: 0 })

      const vesper = addMeal(db, 1, { name: 'Vesper', time: hm('15:00'), validFrom: TOMORROW }, NOW)
      const krippe = addFacility(db, 'Krippe')
      const logged = db.select().from(childAttendanceChanges).all().length
      for (const mealId of [snack, vesper, mealIdOf(db, 'Snack', krippe), 9999]) {
        expect(errorCode(() => tick(lena, { [mealId]: true })), `${mealId}`).toBe('meal_not_on_day')
        expect(errorCode(() => tick(lena, { [lunch]: true, [mealId]: null })), `${mealId}`).toBe('meal_not_on_day')
      }
      // Nothing was written, not even the day.
      expect(db.select().from(childAttendanceChanges).all()).toHaveLength(logged)
      expect(db.select().from(childAttendanceDays).where(eq(childAttendanceDays.date, TODAY)).all()).toEqual([])
      expect(ticksOf(lena)).toEqual([])
      // The planned meal can be ticked on its first day.
      expect(errorCode(() => tick(lena, { [vesper]: true }, TOMORROW))).toBeNull()
      expect(rowOf(lena, TOMORROW).meals[vesper]).toEqual(byHand(true))
    })

    it('sums up the children here and each meal per group of the list, children without group as their own row', () => {
      const bears = addGroup(db, 1, 'Bären')
      const mice = addGroup(db, 1, 'Mäuse')
      addGroup(db, 1, 'Igel') // nobody in it: no row
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben', groupId: bears })
      const cleo = addChild(db, 1, { lastName: 'Christ', firstName: 'Cleo', groupId: bears })
      const dora = addChild(db, 1, { lastName: 'Dorn', firstName: 'Dora', groupId: mice })
      addChild(db, 1, { lastName: 'Zorn', firstName: 'Zoe', groupId: mice })
      arriveAt('08:00', { childId: ben, plannedPickup: hm('15:00') }) // snack and lunch
      arriveAt('11:00', { childId: cleo, plannedPickup: hm('14:00') }) // lunch only
      tick(cleo, { [snack]: true }) // and snack by hand
      setAbsence(db, leitung, { childId: dora, from: TODAY, to: TODAY, kind: 'sick' }, NOW)
      tick(dora, { [lunch]: true }) // by hand although away: counted, but not here
      arriveAt('08:00', { plannedPickup: hm('15:00') })
      leaveAt('11:00', mamaPickup()) // Lena (no group): gone, snack only

      const day = dayOf()
      expect(day.summary).toEqual([
        { groupId: bears, name: 'Bären', here: 2, meals: { [snack]: 2, [lunch]: 2 } },
        { groupId: mice, name: 'Mäuse', here: 0, meals: { [snack]: 0, [lunch]: 1 } },
        { groupId: null, name: '', here: 1, meals: { [snack]: 1, [lunch]: 0 } },
      ])
      expect(day.summary.map(row => row.groupId)).toEqual(day.groups.map(group => group.id))
      // The rows add up to the totals of the day.
      expect(day.summary.reduce((sum, row) => sum + row.here, 0)).toBe(day.counts.present + day.counts.gone)
      for (const meal of day.meals) {
        expect(day.summary.reduce((sum, row) => sum + row.meals[meal.mealId]!, 0)).toBe(day.counts.meals[meal.mealId])
        expect(day.counts.meals[meal.mealId]).toBe(day.children.filter(child => child.meals[meal.mealId]!.counted).length)
      }
    })

    it('reads the ticks of a request body by meal id', () => {
      const body = attendanceDaySchema.parse({ childId: lena, date: TODAY, meals: { [snack]: true, [lunch]: null } })
      updateDay(db, leitung, body, NOW)
      expect(rowOf().meals).toEqual({ [snack]: byHand(true), [lunch]: auto(false) })
      for (const meals of [{ Snack: true }, { [-1]: true }, { [snack]: 'ja' }, { [snack]: undefined }]) {
        expect(() => attendanceDaySchema.parse({ childId: lena, date: TODAY, meals }), JSON.stringify(meals)).toThrow()
      }
    })

    it('has no meal columns and no meal numbers on a day without meals', () => {
      tick(lena, { [lunch]: true }, YESTERDAY)
      removeMeal(db, 1, snack, TODAY, NOW)
      removeMeal(db, 1, lunch, TODAY, NOW)
      arriveAt('08:00')
      const day = dayOf()
      expect(day.meals).toEqual([])
      expect(day.counts.meals).toEqual({})
      expect(day.children.map(child => child.meals)).toEqual([{}])
      expect(day.summary).toEqual([{ groupId: null, name: '', here: 1, meals: {} }])
      expect(errorCode(() => tick(lena, { [lunch]: true }))).toBe('meal_not_on_day')
      // Other fields of the day are saved as before; no meals given is no meal change.
      expect(errorCode(() => updateDay(db, leitung, { childId: lena, date: TODAY, note: 'müde', meals: {} }, NOW))).toBeNull()
      expect(rowOf().note).toBe('müde')
      expect(rowOf(lena, YESTERDAY).meals).toEqual({ [snack]: auto(false), [lunch]: byHand(true) })
    })
  })

  it('lists each child in the group of the day and keeps the group stored with an earlier day', () => {
    const bears = addGroup(db, 1, 'Bären')
    const mice = addGroup(db, 1, 'Mäuse')
    const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben', groupId: bears })
    addChild(db, 1, { lastName: 'Zorn', firstName: 'Zoe', groupId: mice })
    planGroupChange(db, leitung, 1, ben, {
      groupId: mice, date: '2026-10-20',
      keep: { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true },
    }, TODAY, NOW)
    setAbsence(db, leitung, { childId: ben, from: '2026-10-16', to: '2026-10-16', kind: 'sick' }, NOW)

    expect(rowOf(ben, '2026-10-19').groupId).toBe(bears)
    expect(rowOf(ben, '2026-10-20').groupId).toBe(mice)
    expect(rowOf(ben, '2026-10-21').groupId).toBe(mice)
    expect(db.select().from(childAttendanceDays).where(eq(childAttendanceDays.childId, ben)).get()!.groupId).toBe(bears)
    arriveAt('08:00', { childId: ben, date: '2026-10-21', now: berlin('2026-10-21', '08:00') })
    expect(db.select().from(childAttendanceDays).where(eq(childAttendanceDays.date, '2026-10-21')).get()!.groupId).toBe(mice)

    // The groups in their order, children without a group last; within them as the facility sorts (here: same birth date, by first name).
    const day = dayOf('2026-10-19')
    expect(day.groups).toEqual([{ id: bears, name: 'Bären' }, { id: mice, name: 'Mäuse' }, { id: null, name: '' }])
    expect(day.children.map(child => child.name)).toEqual(['Bauer, Ben', 'Zorn, Zoe', 'Meier, Lena'])
    expect(dayOf('2026-10-20').children.map(child => child.name)).toEqual(['Bauer, Ben', 'Zorn, Zoe', 'Meier, Lena'])
    expect(dayOf('2026-10-20').groups).toEqual([{ id: mice, name: 'Mäuse' }, { id: null, name: '' }])
  })

  it('knows only the facility\'s children active on the day', () => {
    const future = addChild(db, 1, { lastName: 'Zukunft', entryDate: '2026-11-01' })
    const gone = addChild(db, 1, { lastName: 'Weg', leftOn: '2026-10-01' })
    const waitlist = addChild(db, 1, { lastName: 'Vormerkung', admissionStatus: 'waitlist', entryDate: null })
    const other = addChild(db, addFacility(db, 'Krippe'), { lastName: 'Fremd' })
    for (const childId of [future, gone, waitlist, other]) {
      expect(errorCode(() => arriveAt('08:00', { childId }))).toBe('child_not_found')
      expect(errorCode(() => updateDay(db, leitung, { childId, date: TODAY, note: 'x' }, NOW))).toBe('child_not_found')
      expect(errorCode(() => attendanceHistory(db, leitung, childId, TODAY))).toBe('child_not_found')
    }
    expect(dayOf().children.map(child => child.childId)).toEqual([lena])
    // The name parts for the search field come along.
    expect(rowOf()).toMatchObject({ name: 'Meier, Lena', firstName: 'Lena', lastName: 'Meier' })
    // Before leaving the child was active.
    // Same birth date: by first name (the facility's default sort is oldest first).
    arriveAt('08:00', { childId: gone, date: '2026-09-30' })
    expect(dayOf('2026-09-30').children.map(child => child.name)).toEqual(['Weg, Kind', 'Meier, Lena'])
  })

  it('corrects and deletes stays, with the same rules', () => {
    arriveAt('08:00')
    leaveAt('15:00', mamaPickup())
    const stayId = rowOf().stays[0]!.id
    updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: hm('15:05') }, NOW)
    expect(rowOf().stays[0]).toMatchObject({ arrived: hm('07:50'), left: hm('15:05'), pickedUpBy: 'Anna Meier' })
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('15:10'), left: hm('15:05') }, NOW))).toBe('leave_before_arrival')
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: hm('15:05'), pickup: { kind: 'contact', id: opa } }, NOW)))
      .toBe('pickup_person_invalid')
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: hm('15:05'), pickup: { kind: 'contact', id: papa } }, NOW)))
      .toBe('pickup_person_invalid')

    // Opened again: nobody picked the child up; closing it needs a person again.
    updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: null }, NOW)
    expect(rowOf().stays[0]).toMatchObject({ left: null, pickedUpBy: null })
    expect(db.select().from(childAttendanceStays).get()!.pickedUpContactId).toBeNull()
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: hm('15:05') }, NOW))).toBe('pickup_person_required')
    updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: hm('15:05'), pickup: mamaPickup() }, NOW)

    arriveAt('16:00')
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: hm('07:50'), left: null }, NOW))).toBe('already_present')

    deleteStay(db, leitung, stayId, NOW)
    expect(rowOf().stays.map(stay => stay.arrived)).toEqual([hm('16:00')])
    expect(errorCode(() => deleteStay(db, leitung, stayId, NOW))).toBe('stay_not_found')
    expect(errorCode(() => updateStay(db, leitung, stayId, { arrived: 0, left: null }, NOW))).toBe('stay_not_found')
  })

  it('corrects a stay to a person who is not registered and back, and logs it', () => {
    arriveAt('08:00')
    leaveAt('15:00', mamaPickup())
    const stayId = rowOf().stays[0]!.id
    const correct = (pickup?: AttendancePickupChoice, left: string | null = '15:00') =>
      updateStay(db, leitung, stayId, { arrived: hm('08:00'), left: left === null ? null : hm(left), ...(pickup ? { pickup } : {}) }, NOW)
    const logged = () => attendanceHistory(db, leitung, lena, TODAY).filter(entry => entry.field.startsWith('pickedUp'))
      .map(entry => [entry.field, readPickupLogValue(entry.before), readPickupLogValue(entry.after)]).reverse()
    const other = (name: string, confirmedWith = '') => ({ name, other: true, confirmedWith })
    const registered = (name: string) => ({ name, other: false, confirmedWith: '' })

    expect(errorCode(() => correct({ kind: 'other', name: '' }))).toBe('pickup_person_required')
    expect(errorCode(() => correct({ kind: 'other', name: 'Max Meier' }))).toBe('pickup_person_invalid')

    correct({ kind: 'other', name: 'Tante Uta', confirmedWith: 'Papa, persönlich' })
    expect(rowOf().stays[0]).toMatchObject({ pickedUpBy: 'Tante Uta', pickedUpOther: true, pickedUpConfirmedWith: 'Papa, persönlich' })
    expect(db.select().from(childAttendanceStays).get()!.pickedUpContactId).toBeNull()
    // Only the times corrected: the person stays as it was, marker and "Rücksprache mit" included.
    correct(undefined, '15:20')
    expect(rowOf().stays[0]).toMatchObject({ left: hm('15:20'), pickedUpBy: 'Tante Uta', pickedUpOther: true, pickedUpConfirmedWith: 'Papa, persönlich' })

    correct(mamaPickup())
    expect(rowOf().stays[0]).toMatchObject({ pickedUpBy: 'Anna Meier', pickedUpOther: false, pickedUpConfirmedWith: '' })
    correct({ kind: 'other', name: 'Tante Uta' })
    // A typo corrected: both sides are marked.
    correct({ kind: 'other', name: 'Tante Ute' })
    // Opened again: nobody picked the child up, no marker.
    correct(undefined, null)
    expect(rowOf().stays[0]).toMatchObject({ left: null, pickedUpBy: null, pickedUpOther: false, pickedUpConfirmedWith: '' })
    correct({ kind: 'other', name: 'Nachbarin Rosa', confirmedWith: 'Mama' })
    deleteStay(db, leitung, stayId, NOW)

    expect(logged()).toEqual([
      ['pickedUpBy', null, registered('Anna Meier')],
      ['pickedUpBy', registered('Anna Meier'), other('Tante Uta', 'Papa, persönlich')],
      ['pickedUpBy', other('Tante Uta', 'Papa, persönlich'), registered('Anna Meier')],
      ['pickedUpBy', registered('Anna Meier'), other('Tante Uta')],
      ['pickedUpBy', other('Tante Uta'), other('Tante Ute')],
      ['pickedUpBy', other('Tante Ute'), null],
      ['pickedUpBy', null, other('Nachbarin Rosa', 'Mama')],
      // Deleted: the person that is gone is still shown as typed by hand.
      ['pickedUpBy', other('Nachbarin Rosa', 'Mama'), null],
    ])
  })

  it('names the contacts without "darf abholen" for the hint on a typed name', () => {
    // Opa Karl may not pick up; Max Meier has a contact ban and is never named; Anna Meier may pick up.
    expect(rowOf().noPickupContacts).toEqual(['Opa Karl'])
    // Still allowed after the hint, typed in another spelling, and stored as typed.
    arriveAt('08:00')
    leaveAt('15:00', { kind: 'other', name: 'opa  karl' })
    expect(rowOf().stays[0]).toMatchObject({ pickedUpBy: 'opa  karl', pickedUpOther: true })
  })

  it('does not let another facility correct or delete a stay or remove an announced person', () => {
    arriveAt('08:00')
    leaveAt('15:00', mamaPickup())
    const stayId = rowOf().stays[0]!.id
    const oma = announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Oma Erika', announcedBy: '' }, NOW)
    const krippe = addFacility(db, 'Krippe')
    const krippeLeitung = asChildViewer(addUser(db, 'krippe', 'admin', null, krippe))

    expect(errorCode(() => updateStay(db, krippeLeitung, stayId, { arrived: hm('07:00'), left: hm('15:00') }, NOW))).toBe('stay_not_found')
    expect(errorCode(() => deleteStay(db, krippeLeitung, stayId, NOW))).toBe('stay_not_found')
    expect(errorCode(() => removeAnnouncement(db, krippeLeitung, oma, NOW))).toBe('announcement_not_found')
    // Nothing changed and nothing was logged for the other facility.
    expect(rowOf()).toMatchObject({
      stays: [expect.objectContaining({ arrived: hm('08:00'), left: hm('15:00') })], announcements: [expect.objectContaining({ id: oma })],
    })
    expect(db.select().from(childAttendanceChanges).all().every(change => change.changedByName === 'leitung')).toBe(true)
    expect(since(krippe)).toBeNull()
  })

  it('refuses stays of a day that overlap; stays that only touch are fine', () => {
    arriveAt('08:00')
    leaveAt('10:00', mamaPickup())
    expect(errorCode(() => arriveAt('09:59'))).toBe('stays_overlap')
    expect(errorCode(() => arriveAt('07:00'))).toBe('stays_overlap')
    arriveAt('11:00')
    leaveAt('12:00', mamaPickup())
    const [first, second] = rowOf().stays.map(stay => stay.id) as [number, number]

    const correct = (stayId: number, arrived: string, left: string | null) =>
      updateStay(db, leitung, stayId, { arrived: hm(arrived), left: left === null ? null : hm(left) }, NOW)
    expect(errorCode(() => correct(second, '09:30', '12:00'))).toBe('stays_overlap')
    expect(errorCode(() => correct(first, '08:00', '11:30'))).toBe('stays_overlap')
    expect(errorCode(() => correct(first, '11:15', '11:45'))).toBe('stays_overlap')
    expect(errorCode(() => correct(first, '07:00', '13:00'))).toBe('stays_overlap')
    // Opened again, the first stay would last into the second.
    expect(errorCode(() => correct(first, '08:00', null))).toBe('stays_overlap')
    expect(rowOf().stays.map(stay => [stay.arrived, stay.left])).toEqual([[hm('08:00'), hm('10:00')], [hm('11:00'), hm('12:00')]])

    correct(first, '08:00', '11:00')
    correct(second, '11:00', null)
    expect(rowOf().stays.map(stay => [stay.arrived, stay.left])).toEqual([[hm('08:00'), hm('11:00')], [hm('11:00'), null]])
    // An arrival after the open stay is still already_present.
    expect(errorCode(() => arriveAt('13:00'))).toBe('already_present')
  })

  it('logs every change with the person, also for a tablet person without account', () => {
    const berta = addEmployee(db, 'Berta Beispiel')
    setTimeTrackingFrom(db, 1, '2026-10-01')
    setPin(db, 1, berta, '654321')
    const tablet = addUser(db, 'tablet', 'terminal')
    const token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, berta, '654321', NOW).token
    const atTablet = resolveChildViewer(db, tablet, token, NOW)
    expect(atTablet).toMatchObject({ id: null, employeeId: berta, name: 'Berta Beispiel' })

    updateDay(db, atTablet, { childId: lena, date: TODAY, note: 'hingefallen' }, NOW)
    expect(rowOf().changed).toBe(false)
    const later = berlin(TODAY, '11:30')
    updateDay(db, atTablet, { childId: lena, date: TODAY, note: 'hingefallen, Knie gekühlt' }, later)
    expect(rowOf()).toMatchObject({ note: 'hingefallen, Knie gekühlt', changed: true })

    expect(attendanceHistory(db, atTablet, lena, TODAY)).toEqual([
      { id: expect.any(Number), field: 'note', before: 'hingefallen', after: 'hingefallen, Knie gekühlt', changedAt: later.toISOString(), changedByName: 'Berta Beispiel' },
      { id: expect.any(Number), field: 'note', before: '', after: 'hingefallen', changedAt: NOW.toISOString(), changedByName: 'Berta Beispiel' },
    ])
    expect(db.select().from(childAttendanceChanges).all().map(row => [row.changedByUserId, row.changedByEmployeeId, row.changedByName]))
      .toEqual([[null, berta, 'Berta Beispiel'], [null, berta, 'Berta Beispiel']])

    // One row per changed field; an unchanged field is not logged.
    arrive(db, atTablet, { childId: lena, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
    leave(db, atTablet, { childId: lena, date: TODAY, time: hm('12:00'), pickup: mamaPickup() }, NOW)
    expect(attendanceHistory(db, leitung, lena, TODAY).map(entry => [entry.field, entry.before, entry.after]).reverse()).toEqual([
      ['note', '', 'hingefallen'], ['note', 'hingefallen', 'hingefallen, Knie gekühlt'],
      ['arrived', '', '8:00'], ['plannedPickup', '', '15:00'],
      ['left', '', '12:00'], ['pickedUpBy', '', 'Anna Meier'],
    ])
    const lunch = mealIdOf(db, 'Mittagessen')
    updateDay(db, leitung, { childId: lena, date: TODAY, note: 'hingefallen, Knie gekühlt', meals: { [lunch]: false } }, NOW)
    expect(attendanceHistory(db, leitung, lena, TODAY)[0])
      .toMatchObject({ field: 'meal:Mittagessen', before: '', after: 'false', changedByName: 'leitung' })
    updateDay(db, leitung, { childId: lena, date: TODAY, meals: { [lunch]: true } }, NOW)
    updateDay(db, leitung, { childId: lena, date: TODAY, meals: { [lunch]: null } }, NOW)
    updateDay(db, leitung, { childId: lena, date: TODAY, meals: { [lunch]: null } }, NOW) // already automatic: nothing logged
    expect(attendanceHistory(db, leitung, lena, TODAY).slice(0, 3).map(entry => [entry.field, entry.before, entry.after])).toEqual([
      ['meal:Mittagessen', 'true', ''], ['meal:Mittagessen', 'false', 'true'], ['meal:Mittagessen', '', 'false'],
    ])
    expect(attendanceHistory(db, leitung, lena, YESTERDAY)).toEqual([])
  })

  describe('month overview', () => {
    const monthOf = (year = 2026, month = 10, now = NOW) => getAttendanceMonth(db, leitung, year, month, now)
    const rowsOf = (childId: number, year = 2026, month = 10, now = NOW) =>
      monthOf(year, month, now).groups.flatMap(group => group.children.filter(child => child.childId === childId).map(child => ({ group, child })))
    const oct = (day: number) => `2026-10-${String(day).padStart(2, '0')}`
    const dayNumbers = (cells: Record<string, unknown>) => Object.keys(cells).map(date => Number(date.slice(8)))
    const move = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }

    it('shows present, sick, vacation, excused and unexcused days with sums; today and the future stay empty', () => {
      // Thursday 1 October: here; Friday 2nd: sick; Mon 5th: vacation; Tue 6th: excused; Thu 8th: came and went home.
      arriveAt('08:00', { date: oct(1) })
      setAbsence(db, leitung, { childId: lena, from: oct(2), to: oct(2), kind: 'sick' }, NOW)
      setAbsence(db, leitung, { childId: lena, from: oct(5), to: oct(5), kind: 'vacation' }, NOW)
      setAbsence(db, leitung, { childId: lena, from: oct(6), to: oct(6), kind: 'excused' }, NOW)
      arriveAt('08:00', { date: oct(8) })
      leave(db, leitung, { childId: lena, date: oct(8), time: hm('15:00'), pickup: mamaPickup() }, NOW)

      const month = monthOf()
      expect(month).toMatchObject({ year: 2026, month: 10 })
      expect(month.days).toHaveLength(31)
      expect(month.days[0]).toEqual({ date: oct(1), grey: false })
      expect(month.days.filter(day => day.grey).map(day => day.date)).toEqual([3, 4, 10, 11, 17, 18, 24, 25, 31].map(oct))
      expect(month.groups).toHaveLength(1)
      expect(month.groups[0]).toMatchObject({ id: null, name: '' })
      const row = month.groups[0]!.children[0]!
      expect(row).toMatchObject({ childId: lena, name: 'Meier, Lena', remark: '' })
      expect(row.cells[oct(1)]).toBe('present')
      expect(row.cells[oct(2)]).toBe('sick')
      expect(row.cells[oct(5)]).toBe('vacation')
      expect(row.cells[oct(6)]).toBe('excused')
      expect(row.cells[oct(7)]).toBe('unexcused')
      expect(row.cells[oct(8)]).toBe('present') // picked up counts as present
      expect(row.cells[oct(9)]).toBe('unexcused')
      expect(row.cells[oct(3)]).toBe('none') // weekend
      expect(row.cells[oct(14)]).toBe('none') // today
      expect(row.cells[oct(20)]).toBe('none') // future
      expect(Object.keys(row.cells)).toHaveLength(31)
      // Unexcused: the past care days 7, 9, 12 and 13 October.
      expect(row.sums).toEqual({ present: 2, sick: 1, vacation: 1, excused: 1, unexcused: 4 })
    })

    it('greys weekends, public holidays and closure days', () => {
      db.insert(closures).values({ facilityId: 1, startDate: '2026-12-24', endDate: '2026-12-24', label: 'Heiligabend', mode: 'closure_day' }).run()
      const month = monthOf(2026, 12)
      expect(month.days).toHaveLength(31)
      expect(month.days.filter(day => day.grey).map(day => Number(day.date.slice(8)))).toEqual([5, 6, 12, 13, 19, 20, 24, 25, 26, 27])
      expect(monthOf(2026, 2).days).toHaveLength(28)
    })

    it('puts a child in both groups after a group change, each with its own days', () => {
      const bears = addGroup(db, 1, 'Bären')
      const mice = addGroup(db, 1, 'Mäuse')
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben', groupId: bears })
      planGroupChange(db, leitung, 1, ben, { groupId: mice, date: oct(20), keep: move }, TODAY, NOW)
      recordFrom(oct(1))
      setAbsence(db, leitung, { childId: ben, from: oct(19), to: oct(19), kind: 'sick' }, NOW)
      // The stored group of an attendance day does not decide; the group history does.
      db.update(childAttendanceDays).set({ groupId: mice }).where(eq(childAttendanceDays.childId, ben)).run()

      const month = monthOf(2026, 10, berlin('2026-10-30', '10:00'))
      expect(month.groups.map(group => [group.id, group.name, group.children.map(child => child.name)]))
        .toEqual([[bears, 'Bären', ['Bauer, Ben']], [mice, 'Mäuse', ['Bauer, Ben']], [null, '', ['Meier, Lena']]])
      const inBears = month.groups[0]!.children[0]!
      const inMice = month.groups[1]!.children[0]!
      expect(dayNumbers(inBears.cells)).toEqual(Array.from({ length: 19 }, (_, index) => index + 1))
      expect(dayNumbers(inMice.cells)).toEqual(Array.from({ length: 12 }, (_, index) => index + 20))
      expect(inBears.cells[oct(19)]).toBe('sick')
      expect(inBears.sums).toMatchObject({ sick: 1, unexcused: 12 })
      expect(inMice.sums).toMatchObject({ sick: 0, unexcused: 8 })
    })

    it('has no cells before the entry, after leaving or before the child moved to this facility', () => {
      const eva = addChild(db, 1, { lastName: 'Ernst', firstName: 'Eva', entryDate: oct(12), leftOn: oct(20) })
      const moved = addChild(db, 1, { lastName: 'Neu', firstName: 'Nina' })
      db.update(children).set({ facilitySince: oct(10) }).where(eq(children.id, moved)).run()
      // Days of the old facility stay with the child but are not shown here.
      db.insert(childAttendanceDays).values({ childId: moved, date: oct(5), absence: 'sick' }).run()
      setAbsence(db, leitung, { childId: moved, from: oct(12), to: oct(12), kind: 'vacation' }, NOW)

      const later = berlin('2026-10-30', '10:00')
      expect(dayNumbers(rowsOf(eva, 2026, 10, later)[0]!.child.cells)).toEqual(Array.from({ length: 9 }, (_, index) => index + 12))
      const movedCells = rowsOf(moved, 2026, 10, later)[0]!.child.cells
      expect(dayNumbers(movedCells)).toEqual(Array.from({ length: 22 }, (_, index) => index + 10))
      expect(movedCells[oct(5)]).toBeUndefined()
      expect(movedCells[oct(12)]).toBe('vacation')
      // A child who is active on no day of the month is not listed at all.
      const future = addChild(db, 1, { lastName: 'Zukunft', entryDate: '2026-11-01' })
      expect(rowsOf(future)).toEqual([])
      expect(rowsOf(eva, 2026, 11)).toEqual([])
      expect(monthOf(2024, 1).groups).toEqual([])
    })

    it('stores the remark of a child and month and logs it on the first day of the month', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      setMonthRemark(db, leitung, { childId: lena, month: '2026-10', remark: '  Eingewöhnung  ' }, NOW)
      expect(rowsOf(lena)[0]!.child.remark).toBe('Eingewöhnung')
      expect(rowsOf(ben)[0]!.child.remark).toBe('')
      expect(rowsOf(lena, 2026, 11)[0]!.child.remark).toBe('')

      const later = berlin(TODAY, '11:00')
      setMonthRemark(db, leitung, { childId: lena, month: '2026-10', remark: 'Eingewöhnung beendet' }, later)
      setMonthRemark(db, leitung, { childId: lena, month: '2026-10', remark: 'Eingewöhnung beendet' }, later)
      expect(rowsOf(lena)[0]!.child.remark).toBe('Eingewöhnung beendet')
      expect(db.select().from(childAttendanceMonths).all()).toHaveLength(1)
      expect(db.select().from(childAttendanceChanges).all().map(row => [row.childId, row.date, row.field, row.before, row.after, row.changedByName]))
        .toEqual([
          [lena, '2026-10-01', 'monthRemark', '', 'Eingewöhnung', 'leitung'],
          [lena, '2026-10-01', 'monthRemark', 'Eingewöhnung', 'Eingewöhnung beendet', 'leitung'],
        ])
      // The remark is no entry of the day: the list does not mark the first of the month as changed.
      expect(rowOf(lena, '2026-10-01').changed).toBe(false)

      const other = addChild(db, addFacility(db, 'Krippe'), { lastName: 'Fremd' })
      const future = addChild(db, 1, { lastName: 'Zukunft', entryDate: '2026-11-01' })
      expect(errorCode(() => setMonthRemark(db, leitung, { childId: other, month: '2026-10', remark: 'x' }, NOW))).toBe('child_not_found')
      expect(errorCode(() => setMonthRemark(db, leitung, { childId: future, month: '2026-10', remark: 'x' }, NOW))).toBe('child_not_found')
      expect(errorCode(() => setMonthRemark(db, leitung, { childId: lena, month: '2026-13', remark: 'x' }, NOW))).toBe('invalid_input')
    })
  })

  describe('settings', () => {
    it('start with no brought-by and no recording yet; the meal times are no attendance settings any more', () => {
      expect(getAttendanceSettings(db, 1)).toEqual({ recordBroughtBy: false, attendanceSince: null })
      setAttendanceSettings(db, 1, { recordBroughtBy: true, attendanceSince: '2026-10-01' })
      expect(getAttendanceSettings(db, 1)).toEqual({ recordBroughtBy: true, attendanceSince: '2026-10-01' })
      expect(dayOf()).toMatchObject({ recordBroughtBy: true })
      setAttendanceSettings(db, 1, { recordBroughtBy: false, attendanceSince: null })
      expect(getAttendanceSettings(db, 1)).toEqual({ recordBroughtBy: false, attendanceSince: null })
    })

    it('refuse invalid dates and belong to one facility', () => {
      const krippe = addFacility(db, 'Krippe')
      const valid = { recordBroughtBy: false, attendanceSince: null }
      for (const attendanceSince of ['2026-02-30', '14.10.2026', '']) {
        expect(errorCode(() => setAttendanceSettings(db, 1, { ...valid, attendanceSince }))).toBe('invalid_date')
      }
      expect(getAttendanceSettings(db, 1)).toEqual(valid)
      setAttendanceSettings(db, krippe, { recordBroughtBy: true, attendanceSince: '2026-09-01' })
      expect(getAttendanceSettings(db, 1)).toEqual(valid)
      expect(errorCode(() => getAttendanceSettings(db, 9999))).toBe('facility_not_found')
    })
  })

  describe('recording start (Anwesenheit erfasst ab)', () => {
    const oct = (day: number) => `2026-10-${String(day).padStart(2, '0')}`
    const lenaMonth = (now = NOW) => getAttendanceMonth(db, leitung, 2026, 10, now).groups[0]!.children.find(child => child.childId === lena)!

    it('shows nothing as unexcused while nothing was ever recorded', () => {
      const later = berlin('2026-10-30', '10:00')
      expect(since()).toBeNull()
      const row = lenaMonth(later)
      expect(Object.values(row.cells).every(cell => cell === 'none')).toBe(true)
      expect(row.sums).toEqual({ present: 0, sick: 0, vacation: 0, excused: 0, unexcused: 0 })
      expect(rowOf(lena, YESTERDAY).status).toBe('not_yet')
      expect(dayOf(YESTERDAY).counts).toMatchObject({ absent: 0, notYet: 1 })
    })

    it('starts on the go-live day: earlier care days stay empty and are not counted', () => {
      const ben = addChild(db, 1, { lastName: 'Bauer', firstName: 'Ben' })
      arriveAt('08:00') // the first entry ever, today (14 October)
      expect(since()).toBe(TODAY)

      // Seen from the 16th: the 15th is unexcused, the days before the go-live are not.
      const friday = berlin('2026-10-16', '10:00')
      const row = lenaMonth(friday)
      expect([oct(1), oct(7), oct(13)].map(date => row.cells[date])).toEqual(['none', 'none', 'none'])
      expect(row.cells[oct(14)]).toBe('present')
      expect(row.cells[oct(15)]).toBe('unexcused')
      expect(row.sums).toEqual({ present: 1, sick: 0, vacation: 0, excused: 0, unexcused: 1 })
      expect(rowOf(ben, YESTERDAY, friday).status).toBe('not_yet')
      expect(dayOf(YESTERDAY, friday).counts).toMatchObject({ absent: 0, notYet: 2 })
      expect(rowOf(ben, oct(15), friday).status).toBe('unexcused')
      expect(dayOf(oct(15), friday).counts).toMatchObject({ absent: 2, notYet: 0 })

      // Another facility has its own start.
      const krippe = addFacility(db, 'Krippe')
      expect(since(krippe)).toBeNull()
    })

    it('is set by the first write of any kind, to its day or today if that is earlier, and then kept', () => {
      const writes: [string, () => void][] = [
        ['absence ahead', () => setAbsence(db, leitung, { childId: lena, from: oct(19), to: oct(23), kind: 'vacation' }, NOW)],
        ['arrival yesterday', () => arriveAt('08:00', { date: YESTERDAY })],
        ['absence range', () => setAbsence(db, leitung, { childId: lena, from: oct(8), to: oct(9), kind: 'sick' }, NOW)],
        ['announcement', () => announcePickup(db, leitung, { childId: lena, date: oct(12), name: 'Oma Erika', announcedBy: '' }, NOW)],
        ['note', () => updateDay(db, leitung, { childId: lena, date: oct(12), note: 'müde' }, NOW)],
        ['meal', () => updateDay(db, leitung, { childId: lena, date: oct(12), meals: { [mealIdOf(db, 'Mittagessen')]: false } }, NOW)],
        ['month remark', () => setMonthRemark(db, leitung, { childId: lena, month: '2026-10', remark: 'Eingewöhnung' }, NOW)],
      ]
      const expected = { 'absence ahead': TODAY, 'arrival yesterday': YESTERDAY, 'absence range': oct(8), 'announcement': oct(12), 'note': oct(12), 'meal': oct(12), 'month remark': TODAY }
      for (const [name, write] of writes) {
        recordFrom(null)
        write()
        expect(since(), name).toBe(expected[name as keyof typeof expected])
      }

      // Once set, a later write for an earlier day does not move it.
      recordFrom(null)
      arriveAt('08:00', { date: oct(12) })
      setAbsence(db, leitung, { childId: lena, from: oct(5), to: oct(5), kind: 'sick' }, NOW)
      expect(since()).toBe(oct(12))
      expect(lenaMonth().cells[oct(5)]).toBe('sick') // the entry still shows
      expect(lenaMonth().cells[oct(6)]).toBe('none')
    })

    it('respects the day set by hand', () => {
      recordFrom(oct(1))
      arriveAt('08:00')
      expect(since()).toBe(oct(1))
      expect(lenaMonth().cells[oct(7)]).toBe('unexcused')
      expect(lenaMonth().sums.unexcused).toBe(9)
    })
  })

  it('goes with the child record', () => {
    arriveAt('08:00')
    announcePickup(db, leitung, { childId: lena, date: TODAY, name: 'Oma Erika', announcedBy: '' }, NOW)
    db.insert(childAttendanceMonths).values({ childId: lena, month: '2026-10', remark: 'Eingewöhnung' }).run()
    expect(db.select().from(childAttendanceChanges).all().length).toBeGreaterThan(0)

    deleteChild(db, 1, lena)

    for (const table of [childAttendanceDays, childAttendanceStays, childPickupAnnouncements, childAttendanceMonths, childAttendanceChanges]) {
      expect(db.select().from(table).all()).toEqual([])
    }
  })
})

describe('child attendance by group rights', () => {
  let db: Db
  let leitung: ChildActor
  let tablet: SessionUser
  let token: string
  let a: number
  let b: number
  let c: number
  let kidA: number
  let kidB: number
  let kidC: number
  let kidNone: number
  let mover: number
  let momOf: Record<number, number>

  /** The person at the tablet as the server sees them with this request (group A, read access to B). */
  const viewer = () => resolveChildViewer(db, tablet, token, NOW) as ChildActor
  const rowOf = (who: ChildActor, childId: number, date = TODAY) =>
    getAttendanceDay(db, who, date, NOW).children.find(child => child.childId === childId)!
  const pickup = (id: number): AttendancePickupChoice => ({ kind: 'contact', id: momOf[id]! })
  const move = { contacts: true, health: true, consents: true, documents: true, careType: true, keyEducator: true }

  beforeEach(() => {
    db = createTestDb()
    leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    a = addGroup(db, 1, 'Bären')
    b = addGroup(db, 1, 'Mäuse')
    c = addGroup(db, 1, 'Füchse')
    setTabletSettings(db, 1, { lockMinutes: 10, showWaitlist: true, showFutureContracts: true })
    tablet = addUser(db, 'tablet', 'terminal')
    const anna = addEmployee(db, 'Anna', { groupId: a })
    setPin(db, 1, anna, '123456')
    setReadAccess(db, 1, a, [b])
    kidA = addChild(db, 1, { lastName: 'Amsel', groupId: a })
    kidB = addChild(db, 1, { lastName: 'Biber', groupId: b })
    kidC = addChild(db, 1, { lastName: 'Chamäleon', groupId: c })
    kidNone = addChild(db, 1, { lastName: 'Dachs', groupId: null })
    mover = addChild(db, 1, { lastName: 'Elch', groupId: b })
    planGroupChange(db, leitung, 1, mover, { groupId: a, date: '2026-10-19', keep: move }, TODAY, NOW)
    momOf = {}
    for (const id of [kidA, kidB, kidC, kidNone, mover]) momOf[id] = addContact(db, leitung, 1, id, contact(), TODAY, NOW)
    token = unlockChildren(db, { id: tablet.id, facilityId: 1 }, anna, '123456', NOW).token
  })

  it('lists every child and flags the own ones and the readable records', () => {
    expect(viewer().groups).toEqual({ own: a, readable: [b] })
    const day = getAttendanceDay(db, viewer(), TODAY, NOW).children
    expect(day.map(child => [child.childId, child.own, child.recordReadable])).toEqual([
      [kidA, true, true], [kidB, false, true], [mover, false, true], [kidC, false, false], [kidNone, true, true],
    ])
    // The group of the day decides `own`, the current group `recordReadable`: the mover is A's from the 19th on.
    expect(rowOf(viewer(), mover, '2026-10-19')).toMatchObject({ own: true, recordReadable: true, groupId: a })
    // Without group access everything is own and readable.
    expect(getAttendanceDay(db, leitung, TODAY, NOW).children.every(child => child.own && child.recordReadable)).toBe(true)
  })

  it('lets the person stamp in and out and announce for a child of another group', () => {
    for (const id of [kidB, kidC]) {
      arrive(db, viewer(), { childId: id, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
      expect(rowOf(viewer(), id).status).toBe('present')
      const oma = announcePickup(db, viewer(), { childId: id, date: TODAY, name: 'Oma Erika', announcedBy: 'Anna' }, NOW)
      leave(db, viewer(), { childId: id, date: TODAY, time: hm('15:00'), pickup: { kind: 'announcement', id: oma } }, NOW)
      expect(rowOf(viewer(), id).status).toBe('gone')
      const again = announcePickup(db, viewer(), { childId: id, date: TODAY, name: 'Opa Karl', announcedBy: '' }, NOW)
      removeAnnouncement(db, viewer(), again, NOW)
      expect(rowOf(viewer(), id).announcements.map(item => item.name)).toEqual(['Oma Erika'])
    }
    // A contact is a valid pickup person as well.
    arrive(db, viewer(), { childId: kidC, date: TODAY, time: hm('16:00'), plannedPickup: hm('17:00') }, NOW)
    leave(db, viewer(), { childId: kidC, date: TODAY, time: hm('16:30'), pickup: pickup(kidC) }, NOW)
    expect(rowOf(viewer(), kidC).stays.at(-1)).toMatchObject({ pickedUpBy: 'Anna Meier' })
  })

  it('offers the same persons to announce for every child, the relation only with a readable record', () => {
    const offer = (id: number) => rowOf(viewer(), id).pickupOptions
    for (const id of [kidA, kidB]) expect(offer(id)).toEqual([{ kind: 'contact', id: momOf[id], name: 'Anna Meier', relation: 'Mutter', announced: false }])
    // Group C is neither own nor readable: the name as in "Geht", no relation from the record.
    expect(offer(kidC)).toEqual([{ kind: 'contact', id: momOf[kidC], name: 'Anna Meier', relation: '', announced: false }])
    // Announcing from the list is open for a foreign child, as announcing by name.
    announcePickup(db, viewer(), { childId: kidC, date: TODAY, name: '', announcedBy: 'Anna', contactId: momOf[kidC] }, NOW)
    expect(rowOf(viewer(), kidC).announcements).toEqual([expect.objectContaining({ name: 'Anna Meier', announcedBy: 'Anna' })])
    expect(offer(kidC)).toEqual([expect.objectContaining({ kind: 'contact', id: momOf[kidC], announced: true })])
    // A contact of another child does not reach this one through the list.
    expect(errorCode(() => announcePickup(db, viewer(), { childId: kidC, date: TODAY, name: '', announcedBy: '', contactId: momOf[kidA] }, NOW)))
      .toBe('pickup_person_invalid')
  })

  /** Every write that is closed to a foreign child (the stay is one of the child of the test). */
  const closedWrites = (id: number, stayId: number): Record<string, () => unknown> => ({
    note: () => updateDay(db, viewer(), { childId: id, date: TODAY, note: 'müde' }, NOW),
    meal: () => updateDay(db, viewer(), { childId: id, date: TODAY, meals: { [mealIdOf(db, 'Mittagessen')]: false } }, NOW),
    plannedPickup: () => updateDay(db, viewer(), { childId: id, date: TODAY, plannedPickup: hm('16:00') }, NOW),
    broughtBy: () => updateDay(db, viewer(), { childId: id, date: TODAY, broughtBy: 'Opa' }, NOW),
    absence: () => setAbsence(db, viewer(), { childId: id, from: TODAY, to: TODAY, kind: 'sick' }, NOW),
    absenceRange: () => setAbsence(db, viewer(), { childId: id, from: TODAY, to: '2026-10-16', kind: null }, NOW),
    updateStay: () => updateStay(db, viewer(), stayId, { arrived: hm('07:00'), left: hm('15:00'), pickup: pickup(id) }, NOW),
    deleteStay: () => deleteStay(db, viewer(), stayId, NOW),
    monthRemark: () => setMonthRemark(db, viewer(), { childId: id, month: '2026-10', remark: 'x' }, NOW),
  })

  it('refuses everything else for a child of another group, for a readable and a hidden one alike', () => {
    for (const id of [kidB, kidC]) {
      const stayId = arrive(db, leitung, { childId: id, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
      const logged = db.select().from(childAttendanceChanges).all().length
      const stays = db.select().from(childAttendanceStays).all()
      const days = db.select().from(childAttendanceDays).all()
      for (const [name, write] of Object.entries(closedWrites(id, stayId))) {
        expect(errorCode(write), `${name} ${id}`).toBe('group_read_only')
      }
      expect(db.select().from(childAttendanceChanges).all()).toHaveLength(logged)
      expect(db.select().from(childAttendanceStays).all()).toEqual(stays)
      expect(db.select().from(childAttendanceDays).all()).toEqual(days)
      expect(db.select().from(childAttendanceMeals).all()).toEqual([])
      expect(db.select().from(childAttendanceMonths).all()).toEqual([])
    }
  })

  it('cannot reach a foreign child through the id of a stay, an announcement or a contact of another child', () => {
    const stayId = arrive(db, leitung, { childId: kidC, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
    const oma = announcePickup(db, leitung, { childId: kidA, date: TODAY, name: 'Oma Erika', announcedBy: '' }, NOW)
    expect(errorCode(() => leave(db, viewer(), { childId: kidC, date: TODAY, time: hm('15:00'), pickup: { kind: 'announcement', id: oma } }, NOW)))
      .toBe('pickup_person_invalid')
    expect(errorCode(() => leave(db, viewer(), { childId: kidC, date: TODAY, time: hm('15:00'), pickup: pickup(kidA) }, NOW)))
      .toBe('pickup_person_invalid')
    expect(errorCode(() => updateStay(db, viewer(), stayId, { arrived: hm('07:00'), left: null }, NOW))).toBe('group_read_only')
    expect(rowOf(leitung, kidC).stays).toEqual([expect.objectContaining({ id: stayId, arrived: hm('08:00'), left: null })])
  })

  it('keeps everything open for the own children and the ones without group', () => {
    for (const id of [kidA, kidNone]) {
      const stayId = arrive(db, viewer(), { childId: id, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
      for (const [name, write] of Object.entries(closedWrites(id, stayId))) {
        // The stay is deleted last, the corrections come before.
        if (name !== 'deleteStay') expect(errorCode(write), `${name} ${id}`).toBeNull()
      }
      expect(errorCode(() => deleteStay(db, viewer(), stayId, NOW))).toBeNull()
      // On a day without a stay the absence is stored (today's goes nowhere: the child had a stay).
      const thursday = '2026-10-15'
      expect(setAbsence(db, viewer(), { childId: id, from: thursday, to: thursday, kind: 'sick' }, NOW), `${id}`).toBe(1)
      expect(rowOf(viewer(), id, thursday).absence, `${id}`).toBe('sick')
    }
  })

  it('judges by the group of the day: a child moved from B to A is foreign before and own from the move on', () => {
    const before = '2026-10-16'
    const after = '2026-10-19'
    expect(errorCode(() => updateDay(db, viewer(), { childId: mover, date: before, note: 'x' }, NOW))).toBe('group_read_only')
    expect(errorCode(() => setAbsence(db, viewer(), { childId: mover, from: before, to: before, kind: 'sick' }, NOW))).toBe('group_read_only')
    expect(errorCode(() => updateDay(db, viewer(), { childId: mover, date: after, note: 'x' }, NOW))).toBeNull()
    expect(setAbsence(db, viewer(), { childId: mover, from: after, to: after, kind: 'sick' }, NOW)).toBe(1)
    expect(rowOf(viewer(), mover, after).absence).toBe('sick')
    // A range over the move reaches the part in B, so it is refused as a whole, with its own hint.
    expect(errorCode(() => setAbsence(db, viewer(), { childId: mover, from: before, to: after, kind: 'vacation' }, NOW))).toBe('absence_foreign_days')
    expect(rowOf(viewer(), mover, before).absence).toBeNull()
    expect(rowOf(viewer(), mover, after).absence).toBe('sick')
    // Stamping is open on both sides.
    expect(errorCode(() => arrive(db, viewer(), { childId: mover, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW))).toBeNull()
  })

  it('judges a day by the group history, not by the group stored on the day', () => {
    const stayId = arrive(db, leitung, { childId: kidB, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
    db.update(childAttendanceDays).set({ groupId: a }).where(eq(childAttendanceDays.childId, kidB)).run()
    expect(errorCode(() => deleteStay(db, viewer(), stayId, NOW))).toBe('group_read_only')
  })

  it('shows the month of every child but lets only the own ones get a remark', () => {
    const month = getAttendanceMonth(db, viewer(), 2026, 10, NOW)
    expect(month.groups.flatMap(group => group.children.map(child => child.childId))).toContain(kidC)
    setMonthRemark(db, viewer(), { childId: kidA, month: '2026-10', remark: 'Eingewöhnung' }, NOW)
    setMonthRemark(db, viewer(), { childId: kidNone, month: '2026-10', remark: 'Eingewöhnung' }, NOW)
    expect(errorCode(() => setMonthRemark(db, viewer(), { childId: kidB, month: '2026-10', remark: 'x' }, NOW))).toBe('group_read_only')
    // The mover belonged to A in the second half of October (so the remark is A's as well), but only to B in September.
    expect(errorCode(() => setMonthRemark(db, viewer(), { childId: mover, month: '2026-10', remark: 'x' }, NOW))).toBeNull()
    expect(errorCode(() => setMonthRemark(db, viewer(), { childId: mover, month: '2026-09', remark: 'x' }, NOW))).toBe('group_read_only')
  })

  it('flags in the month table whose remark the person may write and whose record they may open', () => {
    const flags = (year: number, month: number, who: ChildActor = viewer()) => getAttendanceMonth(db, who, year, month, NOW).groups
      .flatMap(group => group.children.map(child => [group.id, child.childId, child.remarkEditable, child.recordReadable]))
    // The mover shows in B and in A in October; the remark is the same child's, so it is editable in both rows.
    expect(flags(2026, 10)).toEqual([
      [a, kidA, true, true], [a, mover, true, true], [b, kidB, false, true], [b, mover, true, true], [c, kidC, false, false],
      [null, kidNone, true, true],
    ])
    // In September the mover was only in B: foreign.
    expect(flags(2026, 9)).toContainEqual([b, mover, false, true])
    expect(flags(2026, 10, leitung).every(([, , editable, readable]) => editable && readable)).toBe(true)
  })

  it('leaves a viewer without group access unchanged', () => {
    const stayId = arrive(db, leitung, { childId: kidC, date: TODAY, time: hm('08:00'), plannedPickup: hm('15:00') }, NOW)
    updateDay(db, leitung, { childId: kidC, date: TODAY, note: 'müde' }, NOW)
    updateStay(db, leitung, stayId, { arrived: hm('07:00'), left: null }, NOW)
    setMonthRemark(db, leitung, { childId: kidC, month: '2026-10', remark: 'x' }, NOW)
    deleteStay(db, leitung, stayId, NOW)
    expect(rowOf(leitung, kidC)).toMatchObject({ note: 'müde', stays: [] })
  })
})
