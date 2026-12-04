import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import { knowledgeEntries, templateCategories } from '../../server/db/schema'
import { createMissingCategories } from '../../server/services/categoryAdopt'
import { createCalendarEvent, eventAudienceForPrint, eventAudienceOf, loadCalendarEvents, updateCalendarEvent } from '../../server/services/calendar'
import { createContact, createContactCategory, listContacts, renameContactCategory, staffContactCount, updateContact } from '../../server/services/contacts'
import { createNote, listNotes, updateNote, type NotesActor } from '../../server/services/facilityNotes'
import {
  confirmationOverview, createKnowledgeCategory, createKnowledgeEntry, listKnowledge, openKnowledgeCount, updateKnowledgeCategory,
} from '../../server/services/knowledge'
import { listTemplates, updateTemplate, uploadTemplate } from '../../server/services/printTemplates'
import { createCategory, listCategories, updateCategory } from '../../server/services/templateCategories'
import type { AudienceKey } from '../../shared/domain/audience'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { ContactInput, Role, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addUser, createTestDb, errorCode, permissionsOf } from '../helpers/fixtures'

/**
 * „Wer sieht …?“ as checkboxes (shared/domain/audience.ts) across the features: each role sees exactly what its box
 * allows (the tablet too), the Leitung can neither leave out „Leitung“ nor see what lacks it, and the counts follow.
 */
const NOW = new Date('2026-12-04T09:00:00.000Z')
const TODAY = '2026-12-04'
const ALL: AudienceKey[] = ['admin', 'group_lead', 'staff', 'tablet']
const ROLES: Role[] = ['provider', 'admin', 'group_lead', 'observer', 'terminal']
const pdf = () => Buffer.from('%PDF-1.7\ncontent')

describe('„Wer sieht …?“ as checkboxes', () => {
  let db: Db
  const as = (role: Role, facilityId = 1, id = 1) => ({
    id, role, permissions: role === 'terminal' ? new Set<PermissionKey>() : permissionsOf(role), employeeId: null, facilityId,
  })

  beforeEach(() => {
    db = createTestDb()
    addUser(db, 'traeger-1', 'provider')
  })

  describe('Kontakte', () => {
    const contact = (organisation: string, audience: AudienceKey[], more: Partial<ContactInput> = {}): ContactInput => ({
      organisation, person: '', role: '', phone: '', mobile: '', email: '', street: '', postalCode: '', city: '', website: '', note: '',
      audience, ...more,
    })
    const seen = (role: Role) => listContacts(db, as(role)).contacts.map(entry => entry.organisation)
    const firstCategory = () => listContacts(db, as('admin')).categories[0]!.id

    it('„Leitung · Tablet“: Leitung, Träger and the tablet see it; Mitarbeitende and Gruppenleitung do not', () => {
      createContact(db, as('admin'), contact('Leitung und Tablet', ['admin', 'tablet'], { categoryId: firstCategory() }), NOW)
      createContact(db, as('admin'), contact('Für alle', ALL, { categoryId: firstCategory() }), NOW)
      expect(Object.fromEntries(ROLES.map(role => [role, seen(role)]))).toEqual({
        provider: ['Für alle', 'Leitung und Tablet'], admin: ['Für alle', 'Leitung und Tablet'], group_lead: ['Für alle'],
        observer: ['Für alle'], terminal: ['Für alle', 'Leitung und Tablet'],
      })
      // The menu count of the staff follows.
      expect(staffContactCount(db, as('observer'))).toBe(1)
      expect(staffContactCount(db, as('terminal'))).toBe(2)
    })

    it('the category\'s boxes and the contact\'s meet: only those ticked in both see it', () => {
      const id = createContactCategory(db, as('admin'), { name: 'Team', audience: ['admin', 'group_lead', 'staff'] })
      createContact(db, as('admin'), contact('Ohne Tablet', ['admin', 'tablet', 'staff'], { categoryId: id }), NOW)
      expect(seen('terminal')).toEqual([])
      expect(seen('observer')).toEqual(['Ohne Tablet'])
      expect(seen('group_lead')).toEqual([])
    })

    it('the Leitung cannot leave out „Leitung“ (403), the Träger can – and the Leitung no longer sees it', () => {
      const category = firstCategory()
      expect(errorCode(() => createContact(db, as('admin'), contact('X', ['tablet'], { categoryId: category }), NOW))).toBe('forbidden')
      expect(errorCode(() => createContactCategory(db, as('admin'), { name: 'Nur Tablet', audience: ['tablet'] }))).toBe('forbidden')
      expect(errorCode(() => renameContactCategory(db, as('admin'), category, { name: 'Schulen', audience: ['staff'] }))).toBe('forbidden')
      const id = createContact(db, as('provider'), contact('Nur fürs Tablet', ['tablet'], { categoryId: category }), NOW)
      expect(seen('admin')).toEqual([])
      expect(seen('terminal')).toEqual(['Nur fürs Tablet'])
      expect(errorCode(() => updateContact(db, as('admin'), id, contact('Nur fürs Tablet', ALL, { categoryId: category }), NOW)))
        .toBe('address_contact_not_found')
    })
  })

  describe('Wissen', () => {
    const link = (title: string, audience: AudienceKey[], categoryId?: number) => ({
      kind: 'link' as const, title, description: '', asOf: '', url: 'https://www.example.de/x', body: '', needsConfirmation: true, categoryId, audience,
    })

    it('an entry for Gruppenleitung only: Gruppenleitung, Leitung and Träger see it, nobody else; confirmations follow', () => {
      db.delete(knowledgeEntries).run()
      const lea = addEmployee(db, 'Lea Leitung')
      const gina = addEmployee(db, 'Gina Gruppenleitung')
      const mia = addEmployee(db, 'Mia Mitarbeiterin')
      const ohne = addEmployee(db, 'Otto ohne Konto')
      addUser(db, 'lea', 'admin', lea)
      addUser(db, 'gina', 'group_lead', gina)
      addUser(db, 'mia', 'observer', mia)
      const category = createKnowledgeCategory(db, as('admin'), { name: 'Leitungsrunde', audience: ALL })
      const id = createKnowledgeEntry(db, as('admin'), link('Nur Gruppenleitungen', ['admin', 'group_lead'], category), null, NOW)
      const tabletOnly = createKnowledgeEntry(db, as('admin'), link('Am Tablet', ['admin', 'tablet'], category), null, NOW)
      const titles = (role: Role) => listKnowledge(db, as(role)).entries.map(entry => entry.title)
      expect(Object.fromEntries(ROLES.map(role => [role, titles(role)]))).toEqual({
        provider: ['Nur Gruppenleitungen', 'Am Tablet'], admin: ['Nur Gruppenleitungen', 'Am Tablet'], group_lead: ['Nur Gruppenleitungen'],
        observer: [], terminal: ['Am Tablet'],
      })
      // Only who sees it is expected to confirm it: with the account (by its role) or at the tablet.
      const expected = (entry: number) => confirmationOverview(db, as('admin'), entry, TODAY).people.filter(person => person.expected).map(person => person.name)
      expect(expected(id)).toEqual(['Gina Gruppenleitung', 'Lea Leitung'])
      expect(expected(tabletOnly).sort()).toEqual(['Gina Gruppenleitung', 'Lea Leitung', 'Mia Mitarbeiterin', 'Otto ohne Konto'])
      expect(openKnowledgeCount(db, { ...as('observer'), employeeId: mia })).toBe(0)
      expect(openKnowledgeCount(db, { ...as('group_lead'), employeeId: gina })).toBe(1)
      void ohne
    })

    it('the Leitung cannot leave out „Leitung“ at a category (403)', () => {
      const category = createKnowledgeCategory(db, as('admin'), { name: 'Intern', audience: ['admin'] })
      expect(errorCode(() => updateKnowledgeCategory(db, as('admin'), category, { name: 'Intern', audience: ['staff', 'tablet'] }))).toBe('forbidden')
      expect(errorCode(() => createKnowledgeEntry(db, as('admin'), link('X', ['tablet'], category), null, NOW))).toBe('forbidden')
    })
  })

  describe('Notizen', () => {
    const actor = (user: SessionUser) => user as NotesActor
    it('a note for the tablet only (by the Träger): the tablet and the Träger read it, nobody else', () => {
      const traeger = actor(addUser(db, 'traeger-2', 'provider'))
      const leitung = actor(addUser(db, 'leitung', 'admin', addEmployee(db, 'Lea')))
      const users = {
        provider: traeger, admin: leitung, group_lead: actor(addUser(db, 'gina', 'group_lead', addEmployee(db, 'Gina'))),
        observer: actor(addUser(db, 'mia', 'observer', addEmployee(db, 'Mia'))), terminal: actor(addUser(db, 'tablet-1', 'terminal')),
      }
      createNote(db, traeger, { groupId: null, validUntil: null, text: 'Fürs Tablet', audience: ['tablet'] }, NOW)
      createNote(db, leitung, { groupId: null, validUntil: null, text: 'Leitung und Tablet', audience: ['admin', 'tablet'] }, NOW)
      const texts = (role: Role) => listNotes(db, users[role as keyof typeof users], { group: 'all' }, TODAY).current.map(note => note.text).sort()
      expect(Object.fromEntries(ROLES.map(role => [role, texts(role)]))).toEqual({
        provider: ['Fürs Tablet', 'Leitung und Tablet'], admin: ['Leitung und Tablet'], group_lead: [], observer: [],
        terminal: ['Fürs Tablet', 'Leitung und Tablet'],
      })
      // The Leitung cannot leave out „Leitung“ (nor change her note so).
      const id = listNotes(db, leitung, { group: 'all' }, TODAY).current[0]!.id
      let code: string | null = null
      try { updateNote(db, leitung, id, { groupId: null, validUntil: null, text: 'x', audience: ['tablet'] }, NOW) }
      catch (error) { code = (error as { code?: string }).code ?? null }
      expect(code).toBe('forbidden')
    })
  })

  describe('Vorlagen and Bögen-Kategorien', () => {
    it('a category for Leitung and Mitarbeitende: the tablet and the Gruppenleitung see neither it nor its templates', () => {
      db.delete(templateCategories).run()
      const category = createCategory(db, as('admin'), { name: 'Team', audience: ['admin', 'staff'] })
      uploadTemplate(db, as('admin'), { title: 'Urlaubsantrag', scope: 'facility', categoryId: category, audience: ALL }, { data: pdf(), filename: 'u.pdf' }, NOW)
      const names = (role: Role) => listCategories(db, as(role)).map(row => row.name)
      const titles = (role: Role) => listTemplates(db, as(role)).map(row => row.title)
      expect(ROLES.map(role => [role, names(role), titles(role)])).toEqual([
        ['provider', ['Team'], ['Urlaubsantrag']], ['admin', ['Team'], ['Urlaubsantrag']], ['group_lead', [], []],
        ['observer', ['Team'], ['Urlaubsantrag']], ['terminal', [], []],
      ])
      expect(errorCode(() => updateCategory(db, as('admin'), category, { name: 'Team', audience: ['staff'] }))).toBe('forbidden')
      const id = listTemplates(db, as('admin'))[0]!.id
      expect(errorCode(() => updateTemplate(db, as('admin'), id, { title: 'Urlaubsantrag', categoryId: category, audience: ['staff'] }, NOW))).toBe('forbidden')
    })

    it('a category created for the Träger\'s item in another facility carries all four boxes of the acting facility\'s', () => {
      const other = addFacility(db, 'Krippe')
      createCategory(db, as('admin'), { name: 'Hygiene', audience: ['admin', 'tablet'] })
      createMissingCategories(db, 'template', 1, [1, other], 'Hygiene', null)
      const created = db.select().from(templateCategories).where(eq(templateCategories.facilityId, other)).all().find(row => row.name === 'Hygiene')!
      expect(created.audience).toEqual(['admin', 'tablet'])
    })
  })

  describe('Termine: „Auch am Tablet“', () => {
    const event = (onTablet?: boolean) => ({
      date: '2026-12-10', endDate: null, start: null, end: null, title: 'Elternabend', visibility: 'all' as const, groupIds: [], employeeIds: [],
      ...(onTablet === undefined ? {} : { onTablet }),
    })
    const titles = (audience: ReturnType<typeof eventAudienceOf>) =>
      loadCalendarEvents(db, 1, '2026-12-01', '2026-12-31', audience).map(entry => `${entry.title}:${entry.onTablet}`)

    it('is on for a new Termin; off hides it from the tablet only – staff, managers and the printouts keep it', () => {
      const created = createCalendarEvent(db, 1, event())
      expect(created.onTablet).toBe(true)
      updateCalendarEvent(db, 1, created.id, event(false))
      const staffUser = addUser(db, 'mia', 'observer', addEmployee(db, 'Mia'))
      expect(titles(eventAudienceOf(db, { role: 'terminal', permissions: new Set(), employeeId: null }))).toEqual([])
      expect(titles(eventAudienceOf(db, staffUser))).toEqual(['Elternabend:false'])
      expect(titles(eventAudienceOf(db, { role: 'admin', permissions: permissionsOf('admin'), employeeId: null }))).toEqual(['Elternabend:false'])
      // The printout (also printed at the tablet) is unchanged.
      expect(titles(eventAudienceForPrint(db, { role: 'terminal', permissions: new Set(), employeeId: null }, false))).toEqual(['Elternabend:false'])
      // A change without the field keeps it.
      updateCalendarEvent(db, 1, created.id, { ...event(), title: 'Elternabend neu' })
      expect(titles(eventAudienceOf(db, staffUser))).toEqual(['Elternabend neu:false'])
    })
  })
})
