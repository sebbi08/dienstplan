import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'

const MIGRATIONS = 'server/db/migrations'
/** The migration's tag, whatever its number (…_calendar_event_visible_to_all). */
const TAG = (JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }).entries
  .find(entry => entry.tag.endsWith('_calendar_event_visible_to_all'))!.tag

/** A database as the version before TAG left it. */
function databaseBefore() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter(entry => entry.tag < TAG)
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

describe(TAG, () => {
  it('leaves existing Termine off („Für alle sichtbar“ not ticked) and turns it off with the list\'s last person', () => {
    const { db, sqlite } = databaseBefore()
    sqlite.exec(`
      INSERT INTO employees (id, name, facility_id) VALUES (1, 'Anna', 1), (2, 'Ben', 1);
      INSERT INTO calendar_events (id, facility_id, date, title, visibility) VALUES (1, 1, '2026-10-14', 'Gespräch', 'employees');
      INSERT INTO calendar_event_employees (event_id, employee_id) VALUES (1, 1), (1, 2);
    `)
    migrateDb(db, MIGRATIONS)
    const row = () => sqlite.prepare('select visibility, visible_to_all from calendar_events where id = 1').get()
    expect(row()).toEqual({ visibility: 'employees', visible_to_all: 0 })
    sqlite.exec('UPDATE calendar_events SET visible_to_all = 1 WHERE id = 1')
    sqlite.exec('DELETE FROM employees WHERE id = 1')
    expect(row()).toEqual({ visibility: 'employees', visible_to_all: 1 })
    sqlite.exec('DELETE FROM employees WHERE id = 2')
    expect(row()).toEqual({ visibility: 'leaders', visible_to_all: 0 })
  })
})
