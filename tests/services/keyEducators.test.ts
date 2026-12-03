import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { employees } from '../../server/db/schema'
import { ServiceError } from '../../server/lib/errors'
import type { ChildViewer } from '../../server/lib/childViewer'
import { setReadAccess } from '../../server/services/groupReadAccess'
import { keyEducatorOverview } from '../../server/services/keyEducators'
import { setTabletSettings } from '../../server/services/tabletSettings'
import { resolveChildViewer } from '../../server/services/tabletUnlock'
import { keyEducatorsInGroup } from '../../shared/domain/keyEducators'
import type { KeyEducatorChildrenDto, KeyEducatorsDto } from '../../shared/types/api'
import { de } from '../../app/locales/de'
import { addChild, addEmployee, addFacility, addGroup, addUser, asChildViewer, createTestDb } from '../helpers/fixtures'

/**
 * The tab „Bezugserzieher“ (Kinder → Kinder): every Bezugserzieher with the current children and those still to come,
 * the children without one and those whose Bezugserzieher left or changed facility – as the viewer sees the children
 * in the list and the planned children (group scope, the tablet's switches without children.planned); never the tablet.
 */
const TODAY = '2026-12-03'

const names = (list: { lastName: string }[]) => list.map(child => child.lastName)
const sections = (children: KeyEducatorChildrenDto) => ({ current: names(children.current), upcoming: names(children.upcoming) })
const blocks = (dto: KeyEducatorsDto) => dto.educators.map(block => ({ name: block.name, ...sections(block) }))

describe('keyEducatorOverview', () => {
  let db: Db
  let leitung: ChildViewer
  let mice: number
  let bears: number
  let anna: number

  beforeEach(() => {
    db = createTestDb()
    mice = addGroup(db, 1, 'Mäuse')
    bears = addGroup(db, 1, 'Bären')
    setTabletSettings(db, 1, { lockMinutes: 10, showWaitlist: false, showFutureContracts: true })
    leitung = asChildViewer(addUser(db, 'leitung', 'admin'))
    anna = addEmployee(db, 'Anna Muster', { groupId: mice })
  })

  it('lists each Bezugserzieher with the current children (oldest first) and those still to come (by start, undated last)', () => {
    addChild(db, 1, { lastName: 'Jung', birthDate: '2023-05-01', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Alt', birthDate: '2021-01-10', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Mittel', birthDate: '2022-02-01', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Ohnedatum', admissionStatus: 'waitlist', entryDate: null, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Vorgemerkt', admissionStatus: 'waitlist', entryDate: null, plannedEntryDate: '2027-08-01', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Vertrag', entryDate: '2027-02-01', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Geplant', entryDate: null, plannedEntryDate: '2027-01-15', keyEducatorId: anna })
    // Left: on no list any more.
    addChild(db, 1, { lastName: 'Weg', leftOn: '2026-07-31', keyEducatorId: anna })
    const dto = keyEducatorOverview(db, leitung, TODAY)
    expect(blocks(dto)).toEqual([{
      name: 'Anna Muster', current: ['Alt', 'Mittel', 'Jung'], upcoming: ['Geplant', 'Vertrag', 'Vorgemerkt', 'Ohnedatum'],
    }])
    const [block] = dto.educators
    expect(block).toMatchObject({ employeeId: anna, groupName: 'Mäuse' })
    expect(block!.current[0]).toMatchObject({ groupId: bears, groupName: 'Bären', age: { years: 5, months: 10 }, start: null, waitlist: false })
    expect(block!.upcoming.map(child => [child.start, child.waitlist, child.age])).toEqual([
      ['2027-01-15', false, null], ['2027-02-01', false, null], ['2027-08-01', true, null], [null, true, null],
    ])
    expect(dto.without).toEqual({ current: [], upcoming: [] })
    expect(dto.gone).toEqual({ current: [], upcoming: [] })
  })

  it('lists only Bezugserzieher with children, in the order of the employee list, the home group in the header', () => {
    const bert = addEmployee(db, 'Bert Bär', { groupId: bears })
    addEmployee(db, 'Clara Ohnekind')
    const dora = addEmployee(db, 'Dora Ohnegruppe', { leftOn: '2026-12-31' })
    addChild(db, 1, { lastName: 'Dino', keyEducatorId: dora })
    addChild(db, 1, { lastName: 'Bruno', keyEducatorId: bert })
    addChild(db, 1, { lastName: 'Anton', keyEducatorId: anna })
    const dto = keyEducatorOverview(db, leitung, TODAY)
    expect(dto.educators.map(block => [block.name, block.groupName])).toEqual([
      ['Anna Muster', 'Mäuse'], ['Bert Bär', 'Bären'], ['Dora Ohnegruppe', null],
    ])
  })

  it('collects the children without Bezugserzieher and those whose Bezugserzieher left or changed facility', () => {
    const left = addEmployee(db, 'Lena Gegangen', { leftOn: '2026-11-30' })
    const moved = addEmployee(db, 'Mara Gewechselt')
    addChild(db, 1, { lastName: 'Ohne', keyEducatorId: null })
    addChild(db, 1, { lastName: 'OhneKuenftig', entryDate: '2027-03-01', keyEducatorId: null })
    addChild(db, 1, { lastName: 'VonLena', keyEducatorId: left })
    addChild(db, 1, { lastName: 'VonMara', admissionStatus: 'waitlist', entryDate: null, keyEducatorId: moved })
    db.update(employees).set({ facilityId: addFacility(db, 'Krippe') }).where(eq(employees.id, moved)).run()
    const dto = keyEducatorOverview(db, leitung, TODAY)
    expect(dto.educators).toEqual([])
    expect(sections(dto.without)).toEqual({ current: ['Ohne'], upcoming: ['OhneKuenftig'] })
    expect(sections(dto.gone)).toEqual({ current: ['VonLena'], upcoming: ['VonMara'] })
  })

  it('never lists children of another facility', () => {
    const krippe = addFacility(db, 'Krippe')
    addChild(db, krippe, { lastName: 'Fremd', keyEducatorId: anna })
    addChild(db, krippe, { lastName: 'FremdOhne' })
    const dto = keyEducatorOverview(db, leitung, TODAY)
    expect(dto).toEqual({ educators: [], without: { current: [], upcoming: [] }, gone: { current: [], upcoming: [] }, groups: [] })
  })

  it('names the groups of the children listed, in the facility order, for the filter', () => {
    const owls = addGroup(db, 1, 'Eulen')
    addChild(db, 1, { lastName: 'Eule', groupId: owls, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Maus', entryDate: '2027-01-01', groupId: mice })
    addChild(db, 1, { lastName: 'Keine', keyEducatorId: anna })
    expect(keyEducatorOverview(db, leitung, TODAY).groups).toEqual([{ id: mice, name: 'Mäuse' }, { id: owls, name: 'Eulen' }])
  })

  it('shows a Gruppenleitung only the children of the groups she sees, as the list does', () => {
    const owls = addGroup(db, 1, 'Eulen')
    setReadAccess(db, 1, bears, [owls])
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: bears }))
    addChild(db, 1, { lastName: 'Baer', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Eule', groupId: owls, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Maus', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Gruppenlos', groupId: null })
    addChild(db, 1, { lastName: 'MausOhne', groupId: mice })
    const dto = keyEducatorOverview(db, resolveChildViewer(db, lead, undefined), TODAY)
    expect(blocks(dto)).toEqual([{ name: 'Anna Muster', current: ['Baer', 'Eule'], upcoming: [] }])
    expect(names(dto.without.current)).toEqual(['Gruppenlos'])
    expect(dto.groups.map(group => group.name)).toEqual(['Bären', 'Eulen'])
  })

  it('hides from a Gruppenleitung the children still to come of a group she does not see, also with every switch on', () => {
    setTabletSettings(db, 1, { lockMinutes: 10, showWaitlist: true, showFutureContracts: true })
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: bears }))
    addChild(db, 1, { lastName: 'BaerVertrag', entryDate: '2027-01-01', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'MausVertrag', entryDate: '2027-01-01', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'MausVorgemerkt', admissionStatus: 'waitlist', entryDate: null, groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'MausOhne', admissionStatus: 'waitlist', entryDate: null, groupId: mice })
    addChild(db, 1, { lastName: 'MausWeg', entryDate: '2027-01-01', groupId: mice, keyEducatorId: addEmployee(db, 'Alt', { leftOn: '2026-01-31' }) })
    const dto = keyEducatorOverview(db, resolveChildViewer(db, lead, undefined), TODAY)
    expect(blocks(dto)).toEqual([{ name: 'Anna Muster', current: [], upcoming: ['BaerVertrag'] }])
    expect(dto.without).toEqual({ current: [], upcoming: [] })
    expect(dto.gone).toEqual({ current: [], upcoming: [] })
    expect(dto.groups.map(group => group.name)).toEqual(['Bären'])
  })

  it('counts in the header only the children the viewer sees, also under the group filter', () => {
    const owls = addGroup(db, 1, 'Eulen')
    setReadAccess(db, 1, bears, [owls])
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina', { groupId: bears }))
    addChild(db, 1, { lastName: 'Baer', groupId: bears, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Eule', groupId: owls, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'EuleNeu', entryDate: '2027-02-01', groupId: owls, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Maus', groupId: mice, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'MausNeu', entryDate: '2027-02-01', groupId: mice, keyEducatorId: anna })
    const dto = keyEducatorOverview(db, resolveChildViewer(db, lead, undefined), TODAY)
    const heading = (overview: KeyEducatorsDto) => overview.educators
      .map(block => de.children.keyEducators.heading(block.name, block.groupName, block.current.length, block.upcoming.length))
    expect(heading(dto)).toEqual(['Anna Muster (Mäuse) – 2 Kinder, 1 kommt dazu'])
    expect(heading(keyEducatorsInGroup(dto, owls))).toEqual(['Anna Muster (Mäuse) – 1 Kind, 1 kommt dazu'])
    expect(heading(keyEducatorsInGroup(dto, bears))).toEqual(['Anna Muster (Mäuse) – 1 Kind'])
    // A group she does not see brings nothing back, not even through the filter.
    expect(keyEducatorsInGroup(dto, mice).educators).toEqual([])
  })

  it('shows the planned children only as far as the viewer sees them in the list (tablet switches without children.planned)', () => {
    const lead = addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))
    addChild(db, 1, { lastName: 'Vertrag', entryDate: '2027-01-01', keyEducatorId: anna })
    addChild(db, 1, { lastName: 'Vorgemerkt', admissionStatus: 'waitlist', entryDate: null, keyEducatorId: anna })
    addChild(db, 1, { lastName: 'VorgemerktOhne', admissionStatus: 'waitlist', entryDate: null })
    const asLead = () => keyEducatorOverview(db, resolveChildViewer(db, lead, undefined), TODAY)
    // Waitlist off, future contracts on.
    expect(blocks(asLead())).toEqual([{ name: 'Anna Muster', current: [], upcoming: ['Vertrag'] }])
    expect(asLead().without.upcoming).toEqual([])
    setTabletSettings(db, 1, { lockMinutes: 10, showWaitlist: true, showFutureContracts: false })
    expect(blocks(asLead())).toEqual([{ name: 'Anna Muster', current: [], upcoming: ['Vorgemerkt'] }])
    expect(names(asLead().without.upcoming)).toEqual(['VorgemerktOhne'])
    // The Leitung (children.planned) sees every planned child whatever the switches say.
    setTabletSettings(db, 1, { lockMinutes: 10, showWaitlist: false, showFutureContracts: false })
    expect(blocks(asLead())).toEqual([])
    expect(blocks(keyEducatorOverview(db, leitung, TODAY))).toEqual([{ name: 'Anna Muster', current: [], upcoming: ['Vertrag', 'Vorgemerkt'] }])
  })

  it('refuses the tablet (403 forbidden), also unlocked by the Leitung', () => {
    expect(() => keyEducatorOverview(db, { ...leitung, onTablet: true }, TODAY)).toThrow(ServiceError)
    try {
      keyEducatorOverview(db, { ...leitung, onTablet: true }, TODAY)
    }
    catch (error) {
      expect(error).toMatchObject({ statusCode: 403, code: 'forbidden' })
    }
  })
})
