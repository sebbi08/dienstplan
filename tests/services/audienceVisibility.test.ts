import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../server/db/client'
import {
  contactCategorySchema, contactSchema, knowledgeCategoryUpdateSchema, knowledgeEntryFields, noteInputSchema, printTemplateFields, printTemplateSchema,
  templateCategorySchema,
} from '../../server/schemas'
import { knowledgeEntries, templateCategories } from '../../server/db/schema'
import { createMissingCategories } from '../../server/services/categoryAdopt'
import { createCalendarEvent, eventAudienceForPrint, eventAudienceOf, loadCalendarEvents, updateCalendarEvent } from '../../server/services/calendar'
import { createContact, createContactCategory, listContacts, renameContactCategory, staffContactCount, updateContact } from '../../server/services/contacts'
import { createNote, listNotes, updateNote, type NotesActor } from '../../server/services/facilityNotes'
import {
  confirmationOverview, createKnowledgeCategory, createKnowledgeEntry, listKnowledge, openKnowledgeCount, updateKnowledgeCategory,
  updateKnowledgeEntry,
} from '../../server/services/knowledge'
import { listTemplates, updateTemplate, uploadTemplate } from '../../server/services/printTemplates'
import { createCategory, listCategories, updateCategory } from '../../server/services/templateCategories'
import type { AudienceKey } from '../../shared/domain/audience'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { ContactInput, Role, SessionUser } from '../../shared/types/api'
import { addEmployee, addFacility, addGroup, addUser, createTestDb, errorCode, permissionsOf } from '../helpers/fixtures'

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

  /**
   * The Träger's item without „Leitung“, seen by a Gruppenleitung who may edit it: saving it unchanged (a typo fix) keeps
   * the audience as it is – „Leitung“ is never added on her behalf –; a change needs „Leitung“ and her own box.
   */
  describe('editing never widens the audience on its own', () => {
    /** A Gruppenleitung with the Leitung's rights (maintains notes, Wissen, Vorlagen and contacts). */
    const gl = () => ({ ...as('group_lead'), permissions: permissionsOf('admin') })
    const code = (fn: () => unknown) => {
      try { fn(); return null }
      catch (error) { return (error as { code?: string }).code ?? 'error' }
    }

    it('Notizen', () => {
      const traeger = addUser(db, 'traeger-n', 'provider') as NotesActor
      const baeren = addGroup(db, 1, 'Bären')
      const gina = addUser(db, 'gina-n', 'group_lead', addEmployee(db, 'Gina', { groupId: baeren })) as NotesActor
      const note = createNote(db, traeger, { groupId: baeren, validUntil: null, text: 'Tippfeler', audience: ['group_lead', 'staff'] }, NOW)
      expect(updateNote(db, gina, note.id, { groupId: baeren, validUntil: null, text: 'Tippfehler', audience: ['group_lead', 'staff'] }, NOW).audience)
        .toEqual(['group_lead', 'staff'])
      expect(code(() => updateNote(db, gina, note.id, { groupId: baeren, validUntil: null, text: 'x', audience: ['group_lead'] }, NOW))).toBe('forbidden')
      // Her own box stays ticked when she changes it.
      const own = createNote(db, traeger, { groupId: baeren, validUntil: null, text: 'Für Leitung und GL', audience: ['admin', 'group_lead'] }, NOW)
      expect(code(() => updateNote(db, gina, own.id, { groupId: baeren, validUntil: null, text: 'x', audience: ['admin'] }, NOW))).toBe('forbidden')
      const mia = addUser(db, 'mia-n', 'observer', addEmployee(db, 'Mia')) as NotesActor
      expect(code(() => createNote(db, { ...mia, permissions: permissionsOf('admin'), scopes: new Map([['notes.write', 'facility']]) } as unknown as NotesActor,
        { groupId: null, validUntil: null, text: 'x', audience: ['admin', 'tablet'] }, NOW))).toBe('forbidden')
    })

    it('Wissen', () => {
      const category = createKnowledgeCategory(db, as('provider'), { name: 'Nur GL', audience: ['group_lead'] })
      updateKnowledgeCategory(db, gl(), category, { name: 'Nur Gruppenleitungen', audience: ['group_lead'] })
      expect(listKnowledge(db, as('provider')).categories.find(row => row.id === category)!.audience).toEqual(['group_lead'])
      expect(code(() => updateKnowledgeCategory(db, gl(), category, { name: 'X', audience: ['group_lead', 'staff'] }))).toBe('forbidden')
      const open = createKnowledgeCategory(db, as('admin'), { name: 'Offen', audience: ALL })
      const entry = createKnowledgeEntry(db, as('provider'), {
        kind: 'link', title: 'Tippfeler', description: '', asOf: '', url: 'https://www.example.de/x', body: '', needsConfirmation: false,
        categoryId: open, audience: ['group_lead', 'tablet'],
      }, null, NOW)
      updateKnowledgeEntry(db, gl(), entry, {
        kind: 'link', title: 'Tippfehler', description: '', asOf: '', url: 'https://www.example.de/x', body: '', needsConfirmation: false,
        categoryId: open, audience: ['group_lead', 'tablet'],
      }, null, NOW)
      expect(db.select().from(knowledgeEntries).all().find(row => row.id === entry)!.audience).toEqual(['group_lead', 'tablet'])
    })

    it('Vorlagen', () => {
      db.delete(templateCategories).run()
      const category = createCategory(db, as('provider'), { name: 'GL', audience: ['group_lead', 'staff'] })
      updateCategory(db, gl(), category, { name: 'Gruppenleitung', audience: ['group_lead', 'staff'] })
      expect(listCategories(db, as('provider'))[0]!.audience).toEqual(['group_lead', 'staff'])
      expect(code(() => updateCategory(db, gl(), category, { name: 'X', audience: ['group_lead'] }))).toBe('forbidden')
      const open = createCategory(db, as('admin'), { name: 'Offen', audience: ALL })
      const id = uploadTemplate(db, as('provider'), { title: 'Tippfeler', scope: 'facility', categoryId: open, audience: ['group_lead'] },
        { data: pdf(), filename: 'x.pdf' }, NOW)
      updateTemplate(db, gl(), id, { title: 'Tippfehler', categoryId: open, audience: ['group_lead'] }, NOW)
      expect(listTemplates(db, as('provider')).find(row => row.id === id)).toMatchObject({ title: 'Tippfehler', audience: ['group_lead'] })
      // Unticking her own box is refused.
      const mine = uploadTemplate(db, as('admin'), { title: 'Mit GL', scope: 'facility', categoryId: open, audience: ['admin', 'group_lead'] },
        { data: pdf(), filename: 'y.pdf' }, NOW)
      expect(code(() => updateTemplate(db, gl(), mine, { title: 'Mit GL', categoryId: open, audience: ['admin'] }, NOW))).toBe('forbidden')
    })

    it('Kontakte (a Gruppenleitung who maintains the address book)', () => {
      const category = listContacts(db, as('admin')).categories[0]!.id
      const base = { person: '', role: '', phone: '', mobile: '', email: '', street: '', postalCode: '', city: '', website: '', note: '' }
      const id = createContact(db, as('provider'), { ...base, organisation: 'Tippfeler', categoryId: category, audience: ['group_lead'] }, NOW)
      updateContact(db, gl(), id, { ...base, organisation: 'Tippfehler', categoryId: category, audience: ['group_lead'] }, NOW)
      expect(listContacts(db, as('provider')).contacts.find(row => row.id === id)).toMatchObject({ organisation: 'Tippfehler', audience: ['group_lead'] })
      expect(code(() => updateContact(db, gl(), id, { ...base, organisation: 'X', categoryId: category, audience: ['group_lead', 'staff'] }, NOW)))
        .toBe('forbidden')
      const named = createContactCategory(db, as('provider'), { name: 'Nur GL', audience: ['group_lead'] })
      renameContactCategory(db, gl(), named, { name: 'Nur Gruppenleitung', audience: ['group_lead'] })
      expect(listContacts(db, as('provider')).categories.find(row => row.id === named)!.audience).toEqual(['group_lead'])
    })
  })

  /** A page opened before the update sends the old level `visibility`: it counts exactly as the migration mapped it. */
  describe('pages from before the update (old „visibility“)', () => {
    it('maps the old level on create (notes, contact categories, Vorlagen, Wissen) instead of „everyone“', () => {
      const note = noteInputSchema.parse({ groupId: null, validUntil: null, text: 'Konflikt', visibility: 'managers' })
      expect(note.audience).toEqual(['admin'])
      const leitung = addUser(db, 'leitung-old', 'admin', addEmployee(db, 'Lea')) as NotesActor
      expect(createNote(db, leitung, note, NOW).audience).toEqual(['admin'])
      expect(contactCategorySchema.parse({ name: 'Intern', visibility: 'provider' }).audience).toEqual([])
      expect(templateCategorySchema.parse({ name: 'Intern', visibility: 'managers' }).audience).toEqual(['admin'])
      expect(knowledgeCategoryUpdateSchema.parse({ name: 'Intern', visibility: 'all' }).audience).toEqual(ALL)
      expect(contactSchema.parse({
        organisation: 'Schule', person: '', role: '', phone: '', mobile: '', email: '', street: '', postalCode: '', city: '', website: '',
        note: '', visibility: 'managers',
      }).audience).toEqual(['admin'])
      expect(printTemplateFields.parse({ title: 'Brief', categoryId: '3', visibility: 'managers' }).audience).toEqual(['admin'])
      expect(printTemplateSchema.parse({ title: 'Brief', visibility: 'provider' }).audience).toEqual([])
      expect(knowledgeEntryFields.parse({ kind: 'link', title: 'Intern', visibility: 'managers' }).audience).toEqual(['admin'])
      // The new field wins; an unknown old level is refused (not „everyone“).
      expect(noteInputSchema.parse({ groupId: null, validUntil: null, text: 'x', visibility: 'all', audience: ['admin'] }).audience).toEqual(['admin'])
      expect(() => noteInputSchema.parse({ groupId: null, validUntil: null, text: 'x', visibility: 'secret' })).toThrow()
      expect(() => printTemplateFields.parse({ title: 'Brief', visibility: 'secret' })).toThrow()
      // The Leitung still cannot create the Träger's alone through an old page (403).
      let refused: string | null = null
      try { createContactCategory(db, as('admin'), contactCategorySchema.parse({ name: 'Geheim', visibility: 'provider' })) }
      catch (error) { refused = (error as { code?: string }).code ?? null }
      expect(refused).toBe('forbidden')
    })
  })
})
