import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { splitName } from '../../shared/domain/staffLists'

const MIGRATIONS = 'server/db/migrations'

/** A database as the version before 0164 left it. */
function databaseBefore0164() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter(entry => entry.tag.slice(0, 4) <= '0163')
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

describe('0164: Vorname and Nachname prefilled from the display name', () => {
  it('splits every name at the last space, exactly as splitName does', () => {
    const { db, sqlite } = databaseBefore0164()
    const names = [
      'Anna Maria Müller', 'Ben Albers', 'Müller', '  Anna   Maria  Müller  ', 'Anna\tMüller', 'Jean-Luc  de la Cruz', 'Ö Ü', 'A',
      'Zoë Ågren-Łukasz',
    ]
    const insert = sqlite.prepare('INSERT INTO employees (name, short_name, sort_order) VALUES (?, ?, ?)')
    names.forEach((name, index) => insert.run(name, `E${index}`, index))
    migrateDb(db, MIGRATIONS)
    const rows = sqlite.prepare('SELECT name, first_name AS firstName, last_name AS lastName, gender FROM employees ORDER BY sort_order').all() as
      { name: string; firstName: string | null; lastName: string | null; gender: string | null }[]
    expect(rows.map(row => row.name)).toEqual(names)
    for (const row of rows) {
      const split = splitName(row.name)
      expect({ firstName: row.firstName, lastName: row.lastName, gender: row.gender }, row.name)
        .toEqual({ firstName: split.firstName || null, lastName: split.lastName || null, gender: null })
    }
    expect(rows[0]).toMatchObject({ firstName: 'Anna Maria', lastName: 'Müller' })
    expect(rows[2]).toMatchObject({ firstName: null, lastName: 'Müller' })
    expect(rows[3]).toMatchObject({ firstName: 'Anna Maria', lastName: 'Müller' })
    // The lists table starts empty.
    expect(sqlite.prepare('SELECT count(*) AS n FROM staff_lists').get()).toEqual({ n: 0 })
  })
})
