import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { getRetentionSettings } from '../../server/services/retentionSettings'
import { RETENTION_DEFAULTS } from '../../shared/domain/retention'

const MIGRATIONS = 'server/db/migrations'
const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
const TAG = journal.entries.find(entry => entry.tag.endsWith('_restriction_and_defaults'))!.tag

/** A database as the version before the Sperrvermerk left it. */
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

const modeOf = (sqlite: ReturnType<typeof createDb>['sqlite'], facilityId: number) =>
  (sqlite.prepare('SELECT employee_delete AS mode FROM retention_settings WHERE facility_id = ?').get(facilityId) as { mode: string } | undefined)?.mode

// Each test migrates a database up from an older version: slow on a busy machine or CI, so a longer limit.
describe(TAG, { timeout: 240_000 }, () => {
  it('keeps „Leitung und Träger“ for an installation in use, stored settings unchanged', () => {
    const { db, sqlite } = databaseBefore()
    sqlite.exec(`INSERT INTO users (username, password_hash, role) VALUES ('leitung', 'x', 'admin')`)
    sqlite.exec(`INSERT INTO facilities (name) VALUES ('Kita Zwei'), ('Kita Drei')`)
    sqlite.exec(`INSERT INTO retention_settings (facility_id, employee_delete, time_years) VALUES (3, 'off', 5)`)
    migrateDb(db, MIGRATIONS)
    expect(modeOf(sqlite, 1)).toBe('managers')
    expect(modeOf(sqlite, 2)).toBe('managers')
    expect(modeOf(sqlite, 3)).toBe('off')
    // The other settings of the stored row are the defaults of the app.
    const { employeeDelete: _mode, ...rest } = getRetentionSettings(db, 1)
    const { employeeDelete: _default, ...defaults } = RETENTION_DEFAULTS
    expect(rest).toEqual(defaults)
    expect(getRetentionSettings(db, 3).timeYears).toBe(5)
  })

  it('stores nothing for a new installation, which starts with „nur Träger“', () => {
    const { db, sqlite } = databaseBefore()
    migrateDb(db, MIGRATIONS)
    expect(modeOf(sqlite, 1)).toBeUndefined()
    expect(getRetentionSettings(db, 1).employeeDelete).toBe('provider')
  })

  it('adds the Sperrvermerk columns empty', () => {
    const { db, sqlite } = databaseBefore()
    migrateDb(db, MIGRATIONS)
    for (const table of ['children', 'employees']) {
      const columns = (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string; dflt_value: string | null; notnull: number }[])
        .filter(column => column.name.startsWith('restricted_'))
      expect(columns.map(column => [column.name, column.notnull, column.dflt_value]), table).toEqual([
        ['restricted_on', 0, null], ['restricted_reason', 1, '\'\''], ['restricted_by', 1, '\'\''],
      ])
    }
  })
})
