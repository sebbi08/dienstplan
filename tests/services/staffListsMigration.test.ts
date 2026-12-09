import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { seedDefaults } from '../../server/db/seed'
import { categoryHasData } from '../../server/services/employeeDeletion'
import { retentionOverview } from '../../server/services/retentionOverview'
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
      'Zoë Ågren-Łukasz', 'Anna\r\nMüller', '   ', `Anna${' '.repeat(64)}Müller`,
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
    expect(rows[10]).toMatchObject({ firstName: null, lastName: null })
    // The lists table starts empty.
    expect(sqlite.prepare('SELECT count(*) AS n FROM staff_lists').get()).toEqual({ n: 0 })
  })

  it('gives no names back to former employees whose personal data were deleted, so no Löschfrist item reappears', () => {
    const { db, sqlite } = databaseBefore0164()
    sqlite.exec(`
      INSERT INTO employees (id, facility_id, name, short_name, sort_order, left_on) VALUES
        (1, 1, 'Paula Purged', 'PP', 1, '2025-06-30'),
        (2, 1, 'Karl Kept', 'KK', 2, '2025-06-30'),
        (3, 1, 'Clara Current', 'CC', 3, NULL),
        (4, 1, 'Lea Leaving', 'LL', 4, '2099-12-31'),
        (5, 1, 'Pia Pin', 'PI', 5, '2025-06-30');
      UPDATE employees SET street = 'Lindenweg 4' WHERE id = 2;
      UPDATE employees SET pin_lock_level = 1 WHERE id = 5;
      -- Paula's time data are kept (the row stays after „Persönliche Daten“ were deleted).
      INSERT INTO employee_hours (employee_id, weekly_minutes, valid_from) VALUES (1, 2340, '2024-01-01');
    `)
    migrateDb(db, MIGRATIONS)
    seedDefaults(db)
    const names = (id: number) => sqlite.prepare('SELECT first_name AS firstName, last_name AS lastName FROM employees WHERE id = ?').get(id)
    expect(names(1)).toEqual({ firstName: null, lastName: null })
    expect(names(2)).toEqual({ firstName: 'Karl', lastName: 'Kept' })
    expect(names(3)).toEqual({ firstName: 'Clara', lastName: 'Current' })
    expect(names(4)).toEqual({ firstName: 'Lea', lastName: 'Leaving' })
    expect(names(5)).toEqual({ firstName: 'Pia', lastName: 'Pin' })
    // The category „Persönliche Daten“ stays as it was for every former employee.
    expect(categoryHasData(db, 1).immediate).toBe(false)
    expect(categoryHasData(db, 2).immediate).toBe(true)
    expect(categoryHasData(db, 5).immediate).toBe(true)
    const immediateItems = retentionOverview(db, '2026-12-09').filter(item => item.category === 'immediate').map(item => item.name)
    expect(immediateItems).not.toContain('Paula Purged')
    expect(immediateItems).toContain('Karl Kept')
  })
})
