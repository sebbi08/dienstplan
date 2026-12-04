import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { seedDefaults } from '../../server/db/seed'
import { eventAudienceOf, loadCalendarEvents } from '../../server/services/calendar'
import { listContacts } from '../../server/services/contacts'
import { listNotes, type NotesActor } from '../../server/services/facilityNotes'
import { listKnowledge } from '../../server/services/knowledge'
import { listTemplates as listFormTemplates } from '../../server/services/formTemplates'
import { listTemplates } from '../../server/services/printTemplates'
import { listCategories } from '../../server/services/templateCategories'
import type { PermissionKey } from '../../shared/domain/permissions'
import type { Role } from '../../shared/types/api'
import { addUser } from '../helpers/fixtures'

const MIGRATIONS = 'server/db/migrations'
const NOW = '2026-11-01T00:00:00.000Z'
const LEVELS = ['all', 'managers', 'provider'] as const
const MAPPED = { all: 'admin,group_lead,staff,tablet', managers: 'admin', provider: '' }

/** A database as the version before 0158 left it (the three levels all / managers / provider). */
export function databaseBefore0158() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter(entry => entry.tag.slice(0, 4) <= '0157')
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

describe('0158_audience', () => {
  it('maps every level of every table exactly (all → all four, managers → Leitung, provider → nur Träger)', () => {
    const { db, sqlite } = databaseBefore0158()
    const facility = (sqlite.prepare('select id from facilities order by id limit 1').get() as { id: number }).id
    for (const level of LEVELS) {
      sqlite.prepare('insert into contact_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `K ${level}`, level)
      sqlite.prepare(`insert into contacts (facility_id, category_id, organisation, visibility, updated_at)
        values (?, (select id from contact_categories where name = ?), ?, ?, ?)`).run(facility, `K ${level}`, `C ${level}`, level, NOW)
      sqlite.prepare('insert into template_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `T ${level}`, level)
      sqlite.prepare(`insert into print_templates (facility_id, title, category_name, visibility, mime_type, size, data, uploaded_at, updated_at)
        values (null, ?, 'T', ?, 'application/pdf', 1, x'00', ?, ?)`).run(`P ${level}`, level, NOW, NOW)
      sqlite.prepare('insert into knowledge_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `W ${level}`, level)
      sqlite.prepare(`insert into knowledge_entries (facility_id, category_id, visibility, kind, title, version_at, created_at, updated_at)
        values (?, (select id from knowledge_categories where name = ?), ?, 'text', ?, ?, ?, ?)`).run(facility, `W ${level}`, level, `E ${level}`, NOW, NOW, NOW)
      sqlite.prepare(`insert into facility_notes (facility_id, text, created_at, created_by, visibility) values (?, ?, ?, 'x', ?)`)
        .run(facility, `N ${level}`, NOW, level)
    }
    sqlite.prepare(`insert into calendar_events (facility_id, date, title, visibility) values (?, '2026-12-01', 'Elternabend', 'all')`).run(facility)
    migrateDb(db, MIGRATIONS)

    const mapped = (table: string, label: string) => sqlite.prepare(`select ${label} as label, visibility, audience from ${table} where ${label} like '% %'`).all() as
      { label: string; visibility: typeof LEVELS[number]; audience: string }[]
    for (const [table, label] of [['contact_categories', 'name'], ['contacts', 'organisation'], ['template_categories', 'name'],
      ['print_templates', 'title'], ['knowledge_categories', 'name'], ['knowledge_entries', 'title'], ['facility_notes', 'text']] as const) {
      const rows = mapped(table, label)
      expect(rows.length, table).toBeGreaterThanOrEqual(3)
      for (const row of rows) expect(row.audience, `${table} ${row.label}`).toBe(MAPPED[row.visibility])
    }
    // Rows from before (the example categories every facility got) are for everyone.
    expect(sqlite.prepare(`select distinct audience from template_categories where name not like '% %'`).all())
      .toEqual([{ audience: MAPPED.all }])
    expect(sqlite.prepare('select on_tablet from calendar_events').all()).toEqual([{ on_tablet: 1 }])
  })

  it('every role sees exactly what it saw before (contacts, notes, „Wissen“, Vorlagen), the tablet keeps its Termine', () => {
    const { db, sqlite } = databaseBefore0158()
    const facility = (sqlite.prepare('select id from facilities order by id limit 1').get() as { id: number }).id
    for (const level of LEVELS) {
      // A contact of the level in a category for all, and one for all in a category of the level (the stricter counted).
      sqlite.prepare('insert into contact_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `K ${level}`, level)
      const open = (sqlite.prepare(`select id from contact_categories where facility_id = ? and visibility = 'all' order by id limit 1`).get(facility) as { id: number }).id
      const insertContact = sqlite.prepare(`insert into contacts (facility_id, category_id, organisation, visibility, updated_at) values (?, ?, ?, ?, ?)`)
      insertContact.run(facility, open, `Kontakt ${level}`, level, NOW)
      insertContact.run(facility, (sqlite.prepare('select id from contact_categories where name = ?').get(`K ${level}`) as { id: number }).id,
        `In Kategorie ${level}`, 'all', NOW)
      sqlite.prepare(`insert into facility_notes (facility_id, text, created_at, created_by, visibility) values (?, ?, ?, 'x', ?)`)
        .run(facility, `Notiz ${level}`, NOW, level)
      sqlite.prepare('insert into knowledge_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `W ${level}`, level)
      sqlite.prepare(`insert into knowledge_entries (facility_id, category_id, visibility, kind, title, url, version_at, created_at, updated_at)
        values (?, (select id from knowledge_categories where name = ?), 'all', 'link', ?, 'https://example.de', ?, ?, ?)`)
        .run(facility, `W ${level}`, `Wissen ${level}`, NOW, NOW, NOW)
      sqlite.prepare('insert into template_categories (facility_id, name, sort_order, visibility) values (?, ?, 99, ?)').run(facility, `Vorlagen ${level}`, level)
    }
    // A PDF of each level in a category for all, and a Bogen in the category of each level.
    for (const level of LEVELS) {
      sqlite.prepare(`insert into print_templates (facility_id, title, category_id, visibility, mime_type, size, data, uploaded_at, updated_at)
        values (?, ?, (select id from template_categories where name = 'Vorlagen all'), ?, 'application/pdf', 1, x'00', ?, ?)`)
        .run(facility, `PDF ${level}`, level, NOW, NOW)
      sqlite.prepare(`insert into form_templates (facility_id, kind, name, content, created_at, updated_at, category_id)
        values (?, 'staff', ?, '{"sections":[]}', ?, ?, (select id from template_categories where name = ?))`)
        .run(facility, `Bogen ${level}`, NOW, NOW, `Vorlagen ${level}`)
    }
    sqlite.prepare(`insert into calendar_events (facility_id, date, title, visibility) values (?, '2026-12-01', 'Elternabend', 'all')`).run(facility)
    // Who saw which level until now: the Träger all three, Leitung (who maintains the contacts) all but the Träger's, the rest „all“.
    const seenBefore: Record<Role, readonly string[]> = {
      provider: LEVELS, admin: ['all', 'managers'], group_lead: ['all'], observer: ['all'], terminal: ['all'],
    }
    migrateDb(db, MIGRATIONS)
    seedDefaults(db)
    const users = Object.fromEntries((['provider', 'admin', 'group_lead', 'observer', 'terminal'] as const).map(role => [role, addUser(db, `user-${role}`, role)]))
    for (const role of ['provider', 'admin', 'group_lead', 'observer', 'terminal'] as const) {
      const viewer = { ...users[role]!, facilityId: facility }
      const expected = (prefix: string) => seenBefore[role].map(level => `${prefix} ${level}`)
      const contactNames = listContacts(db, viewer).contacts.map(entry => entry.organisation)
      expect(contactNames.filter(name => name.startsWith('Kontakt ')).sort(), `${role} contacts`).toEqual(expected('Kontakt').sort())
      expect(contactNames.filter(name => name.startsWith('In Kategorie ')).sort(), `${role} categories`).toEqual(expected('In Kategorie').sort())
      expect(listNotes(db, viewer as NotesActor, { group: 'all' }, '2026-11-01').current.map(note => note.text).filter(text => text.startsWith('Notiz ')).sort(),
        `${role} notes`).toEqual(expected('Notiz').sort())
      expect(listKnowledge(db, viewer).entries.map(entry => entry.title).filter(title => title.startsWith('Wissen ')).sort(), `${role} knowledge`)
        .toEqual(expected('Wissen').sort())
      expect(listCategories(db, viewer).map(row => row.name).filter(name => name.startsWith('Vorlagen ')).sort(), `${role} templates`)
        .toEqual(expected('Vorlagen').sort())
      expect(listTemplates(db, viewer).map(row => row.title).filter(title => title.startsWith('PDF ')).sort(), `${role} PDFs`)
        .toEqual(expected('PDF').sort())
      expect(listFormTemplates(db, facility, undefined, viewer).map(row => row.name).filter(name => name.startsWith('Bogen ')).sort(), `${role} Bögen`)
        .toEqual(expected('Bogen').sort())
    }
    // Rights other than the defaults: contacts went by contacts.manage, not by role.
    const without = (user: typeof users.admin, key: PermissionKey) => ({ ...user!, facilityId: facility, permissions: new Set([...user!.permissions].filter(other => other !== key)) })
    const withKey = (user: typeof users.admin, key: PermissionKey) => ({ ...user!, facilityId: facility, permissions: new Set([...user!.permissions, key]) })
    const contactsOf = (viewer: Parameters<typeof listContacts>[1]) => listContacts(db, viewer).contacts.map(entry => entry.organisation)
      .filter(name => name.startsWith('Kontakt ')).sort()
    // A Leitung without „Kontakte: pflegen“ saw only „all“; a Gruppenleitung or Mitarbeiter with it also „managers“.
    expect(contactsOf(without(users.admin, 'contacts.manage'))).toEqual(['Kontakt all'])
    expect(contactsOf(withKey(users.group_lead, 'contacts.manage'))).toEqual(['Kontakt all', 'Kontakt managers'])
    expect(contactsOf(withKey(users.observer, 'contacts.manage'))).toEqual(['Kontakt all', 'Kontakt managers'])
    const tablet = eventAudienceOf(db, users.terminal!)
    expect(loadCalendarEvents(db, facility, '2026-12-01', '2026-12-31', tablet).map(entry => entry.title)).toEqual(['Elternabend'])
  })

  it('maps the visibility kept with a request to sign', () => {
    const { db, sqlite } = databaseBefore0158()
    const facility = (sqlite.prepare('select id from facilities order by id limit 1').get() as { id: number }).id
    const insert = sqlite.prepare(`insert into sign_requests (facility_id, created_at, title, source_kind, file_size, file_sha256, source_visibility, target_folder)
      values (?, ?, ?, ?, 1, 'x', ?, 'correspondence')`)
    insert.run(facility, NOW, 'all', 'template', 'all')
    insert.run(facility, NOW, 'managers', 'template', 'managers')
    insert.run(facility, NOW, 'provider', 'template', 'provider')
    insert.run(facility, NOW, 'document', 'document', null)
    migrateDb(db, MIGRATIONS)
    expect(sqlite.prepare('select title, source_audience as audience from sign_requests order by id').all()).toEqual([
      { title: 'all', audience: MAPPED.all }, { title: 'managers', audience: 'admin' }, { title: 'provider', audience: '' },
      { title: 'document', audience: null },
    ])
  })
})
