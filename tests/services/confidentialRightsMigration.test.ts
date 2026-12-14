import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb, type Db } from '../../server/db/client'
import { accountRights } from '../../server/services/permissions'
import type { Role } from '../../shared/types/api'

const MIGRATIONS = 'server/db/migrations'
const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
const TAG = journal.entries.find(entry => entry.tag.endsWith('_confidential_notes'))!.tag

/** A database as the version before „Vertrauliches öffnen“ left it. */
function databaseBefore() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const entries = journal.entries.slice(0, journal.entries.findIndex(entry => entry.tag === TAG))
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }))
  for (const entry of entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

/** An account as the old version stored it – plain SQL, since the app's code may read columns of later migrations. */
function addAccount(sqlite: ReturnType<typeof createDb>['sqlite'], username: string, role: Role, overrides: [string, 'grant' | 'revoke'][] = []) {
  const id = Number(sqlite.prepare(`INSERT INTO users (username, password_hash, role, facility_id) VALUES (?, 'x', ?, 1)`).run(username, role).lastInsertRowid)
  for (const [bundle, effect] of overrides) {
    sqlite.prepare('INSERT INTO user_bundle_overrides (user_id, bundle, effect) VALUES (?, ?, ?)').run(id, bundle, effect)
  }
  return { id, role, username }
}

const rights = (db: Db, person: { id: number; role: Role }) => accountRights(db, { ...person, facilityId: 1 }).permissions

/**
 * Before, „eintragen und Akten ändern“ (children.edit) opened confidential documents: afterwards every Gruppenleitung
 * and Mitarbeiter opens them exactly if they had that right; the Leitung always (fixed), the Träger as ever.
 */
function expectNobodyLoses(db: Db, people: { id: number; role: Role; username: string }[]) {
  for (const person of people.filter(one => one.role === 'group_lead' || one.role === 'observer')) {
    const now = rights(db, person)
    expect(now.has('children.confidential'), person.username).toBe(now.has('children.edit'))
  }
  for (const person of people.filter(one => one.role === 'admin' || one.role === 'provider')) {
    expect(rights(db, person).has('children.confidential'), person.username).toBe(true)
  }
}

describe(TAG, () => {
  it('adds the column „vertraulich“ to the notes, off for every note there was', () => {
    const { db, sqlite } = databaseBefore()
    sqlite.exec(`INSERT INTO children (facility_id, first_name, last_name, birth_date, created_at) VALUES (1, 'Lena', 'Kind', '2022-01-01', 'x')`)
    sqlite.exec(`INSERT INTO child_notes (child_id, date, text, created_at) VALUES (1, '2026-10-01', 'alt', 'x')`)
    migrateDb(db, MIGRATIONS)
    expect(sqlite.prepare('SELECT text, confidential FROM child_notes').all()).toEqual([{ text: 'alt', confidential: 0 }])
  })

  it('without stored role settings: the Gruppenleitung keeps it by role, Mitarbeiter by their exception', () => {
    const { db, sqlite } = databaseBefore()
    const people = [
      addAccount(sqlite, 'leitung', 'admin'),
      addAccount(sqlite, 'leitung-ohne-akten', 'admin', [['childrenEdit', 'revoke']]),
      addAccount(sqlite, 'gl', 'group_lead'),
      addAccount(sqlite, 'gl-ohne-akten', 'group_lead', [['childrenEdit', 'revoke']]),
      addAccount(sqlite, 'ma', 'observer'),
      addAccount(sqlite, 'ma-akten', 'observer', [['childrenEdit', 'grant']]),
      addAccount(sqlite, 'ma-ansehen', 'observer', [['childrenView', 'grant']]),
      addAccount(sqlite, 'traeger', 'provider', [['childrenEdit', 'grant']]),
    ]
    migrateDb(db, MIGRATIONS)
    expect(sqlite.prepare(`SELECT role, enabled FROM role_bundles WHERE bundle = 'childrenConfidential'`).all()).toEqual([
      { role: 'group_lead', enabled: 1 },
    ])
    expect(sqlite.prepare(`SELECT u.username, o.effect FROM user_bundle_overrides o JOIN users u ON u.id = o.user_id
      WHERE o.bundle = 'childrenConfidential' ORDER BY u.id`).all()).toEqual([
      { username: 'gl-ohne-akten', effect: 'revoke' },
      { username: 'ma-akten', effect: 'grant' },
    ])
    expectNobodyLoses(db, people)
    // The Leitung has it fixed, even where „eintragen und Akten ändern“ was taken away.
    expect(rights(db, people[1]!).has('children.confidential')).toBe(true)
    expect(rights(db, people[4]!).has('children.confidential')).toBe(false)
  })

  it('with stored role settings: each role gets the switch where „eintragen und Akten ändern“ was on', () => {
    const { db, sqlite } = databaseBefore()
    sqlite.exec(`INSERT INTO role_bundles (role, bundle, enabled, scope) VALUES
      ('group_lead', 'childrenEdit', 0, NULL), ('observer', 'childrenEdit', 1, 'group')`)
    const people = [
      addAccount(sqlite, 'gl', 'group_lead'),
      addAccount(sqlite, 'gl-akten', 'group_lead', [['childrenEdit', 'grant']]),
      addAccount(sqlite, 'ma', 'observer'),
      addAccount(sqlite, 'ma-ohne-akten', 'observer', [['childrenEdit', 'revoke']]),
    ]
    migrateDb(db, MIGRATIONS)
    expect(sqlite.prepare(`SELECT role, enabled FROM role_bundles WHERE bundle = 'childrenConfidential'`).all()).toEqual([
      { role: 'observer', enabled: 1 },
    ])
    expect(sqlite.prepare(`SELECT u.username, o.effect FROM user_bundle_overrides o JOIN users u ON u.id = o.user_id
      WHERE o.bundle = 'childrenConfidential' ORDER BY u.id`).all()).toEqual([
      { username: 'gl-akten', effect: 'grant' },
      { username: 'ma-ohne-akten', effect: 'revoke' },
    ])
    expectNobodyLoses(db, people)
  })

  it('writes nothing on a fresh install: the new defaults apply (Gruppenleitung and Mitarbeiter without it)', () => {
    const { db, sqlite } = databaseBefore()
    migrateDb(db, MIGRATIONS)
    expect(sqlite.prepare(`SELECT * FROM role_bundles WHERE bundle = 'childrenConfidential'`).all()).toEqual([])
    const gl = addAccount(sqlite, 'gl', 'group_lead')
    const leitung = addAccount(sqlite, 'leitung', 'admin')
    expect(rights(db, gl).has('children.edit')).toBe(true)
    expect(rights(db, gl).has('children.confidential')).toBe(false)
    expect(rights(db, leitung).has('children.confidential')).toBe(true)
  })
})
