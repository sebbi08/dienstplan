import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { DEFAULT_DOCUMENT_TYPES } from '../../server/db/seed'
import { listDocumentTypes } from '../../server/services/documentTypes'
import { addFacility, createTestDb } from '../helpers/fixtures'

const MIGRATIONS = 'server/db/migrations'
const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
const TAG = journal.entries.find(entry => entry.tag.endsWith('_privacy_information_document'))!.tag
const NAME = 'Datenschutzinformation erhalten'

/** A database as the version before the document type left it. */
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

const typesOf = (sqlite: ReturnType<typeof createDb>['sqlite'], facilityId: number) =>
  sqlite.prepare('SELECT name, important, required, confidential_default AS confidential, sort_order AS sortOrder FROM document_types WHERE facility_id = ? ORDER BY sort_order').all(facilityId) as
    { name: string; important: number; required: number; confidential: number; sortOrder: number }[]

// Each test migrates a database up from an older version: slow on a busy machine or CI, so a longer limit.
describe(TAG, { timeout: 240_000 }, () => {
  it('gives every facility the optional type „Datenschutzinformation erhalten“ after its own types, once', () => {
    const { db, sqlite } = databaseBefore()
    sqlite.exec(`INSERT INTO facilities (name) VALUES ('Kita Zwei')`)
    // A facility that made such a type by hand (any spelling) keeps it and gets no second one.
    sqlite.exec(`INSERT INTO document_types (facility_id, name, sort_order) VALUES (2, 'DATENSCHUTZINFORMATION ERHALTEN', 40)`)
    const before = typesOf(sqlite, 1).length
    migrateDb(db, MIGRATIONS)
    const first = typesOf(sqlite, 1)
    expect(first).toHaveLength(before + 1)
    expect(first.at(-1)).toEqual({ name: NAME, important: 0, required: 0, confidential: 0, sortOrder: first.at(-2)!.sortOrder + 1 })
    expect(typesOf(sqlite, 2).filter(type => type.name.toLowerCase() === NAME.toLowerCase())).toHaveLength(1)
  })

  it('is one of the types a new facility starts with, never required', () => {
    expect(DEFAULT_DOCUMENT_TYPES.find(type => type.name === NAME)).toMatchObject({ important: false, required: false, confidentialDefault: false })
    const db = createTestDb()
    const other = addFacility(db, 'Kita Neu')
    for (const facilityId of [1, other]) {
      expect(listDocumentTypes(db, facilityId).filter(type => type.name === NAME), String(facilityId)).toHaveLength(1)
    }
  })
})
