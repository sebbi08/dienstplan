import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { callOrder } from '../../shared/domain/callOrder'
import { createDb, migrateDb } from '../../server/db/client'
import { childContacts } from '../../server/db/schema'

const MIGRATIONS = 'server/db/migrations'

/** A database as the version before 0194 left it (one „Anrufen als Nr.“ per person). */
function databaseBefore0194() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter(entry => entry.tag.slice(0, 4) <= '0193')
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

interface Before {
  child: number; sort: number; name: string; rank: number | null; parent?: boolean; ban?: boolean; mobile?: string; home?: string; work?: string
}

/** The list of the box „Wichtig“ before: parents by rank, then without, then the others by rank – each with all numbers. */
const oldList = (contacts: Before[], child: number): string[] => contacts
  .filter(contact => contact.child === child && !contact.ban && (contact.parent || contact.rank !== null))
  .map((contact, index) => ({ contact, index }))
  .sort((a, b) => Number(!!b.contact.parent) - Number(!!a.contact.parent)
    || (a.contact.rank ?? Infinity) - (b.contact.rank ?? Infinity) || a.contact.sort - b.contact.sort || a.index - b.index)
  // Infinity - Infinity is NaN, which `||` passes on to the next rule.
  .flatMap(({ contact }) => [contact.mobile, contact.home, contact.work].filter(Boolean).map(number => `${contact.name} ${number}`))

const CONTACTS: Before[] = [
  // Child 1: ties, unranked parents, empty numbers, equal sort_order, bans.
  { child: 1, sort: 0, name: 'Oma', rank: 1, home: '10', work: '11' },
  { child: 1, sort: 1, name: 'Papa', rank: null, parent: true, mobile: '12', work: '13' },
  { child: 1, sort: 2, name: 'Mama', rank: 2, parent: true, mobile: '14', home: '15', work: '16' },
  { child: 1, sort: 3, name: 'Stiefpapa', rank: 2, parent: true, work: '17' },
  { child: 1, sort: 4, name: 'Opa', rank: 1, mobile: '18' },
  { child: 1, sort: 4, name: 'Tante', rank: 1, mobile: '19' },
  { child: 1, sort: 5, name: 'Nachbarin', rank: null, mobile: '20' },
  { child: 1, sort: 6, name: 'Onkel', rank: 1, ban: true, parent: true, mobile: '21' },
  { child: 1, sort: 7, name: 'Patin', rank: 3 },
  // Child 2 (archived): its own count from 1.
  { child: 2, sort: 1, name: 'Mutter', rank: null, parent: true, home: '30' },
  { child: 2, sort: 0, name: 'Oma', rank: 20, home: '31' },
  // Child 3: no number at all; child 4: only at a person with a contact ban.
  { child: 3, sort: 0, name: 'Vater', rank: null, parent: true, mobile: '40', home: '41' },
  { child: 3, sort: 1, name: 'Oma', rank: null, mobile: '42' },
  { child: 4, sort: 0, name: 'Vater', rank: 1, parent: true, ban: true, mobile: '50' },
  { child: 4, sort: 1, name: 'Mutter', rank: null, parent: true, mobile: '51' },
]

describe('0194: „Anrufen als Nr.“ per phone', () => {
  it('spreads the order per person over the single numbers, and every list stays as it was', () => {
    const { db, sqlite } = databaseBefore0194()
    const insertChild = sqlite.prepare(`INSERT INTO children (id, facility_id, last_name, first_name, birth_date, entry_date, left_on, created_at)
      VALUES (?, 1, 'Muster', ?, '2022-01-01', '2024-09-01', ?, 'x')`)
    for (const id of [1, 2, 3, 4]) insertChild.run(id, `Kind ${id}`, id === 2 ? '2025-07-31' : null)
    const insert = sqlite.prepare(`INSERT INTO child_contacts (child_id, sort_order, name, emergency_rank, is_guardian, contact_ban, phone_mobile, phone_home, phone_work)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    for (const c of CONTACTS) insert.run(c.child, c.sort, c.name, c.rank, c.parent ? 1 : 0, c.ban ? 1 : 0, c.mobile ?? '', c.home ?? '', c.work ?? '')
    migrateDb(db, MIGRATIONS)

    const rows = db.select().from(childContacts).orderBy(childContacts.sortOrder, childContacts.id).all()
    const after = (child: number) => callOrder(rows.filter(row => row.childId === child)).map(entry => `${entry.contact.name} ${entry.number}`)
    for (const child of [1, 2, 3, 4]) expect(after(child), `Kind ${child}`).toEqual(oldList(CONTACTS, child))
    expect(after(1)).toEqual([
      'Mama 14', 'Mama 15', 'Mama 16', 'Stiefpapa 17', 'Papa 12', 'Papa 13', 'Oma 10', 'Oma 11', 'Opa 18', 'Tante 19',
    ])

    const ranks = (child: number) => rows.filter(row => row.childId === child)
      .flatMap(row => [row.callRankMobile, row.callRankHome, row.callRankWork]).filter(rank => rank !== null).sort((a, b) => a - b)
    // From 1 without gaps, per child; none where no contact without a ban had one.
    expect([ranks(1), ranks(2), ranks(3), ranks(4)]).toEqual([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 2], [], []])
    // Never at a contact ban, an empty phone or a contact who was in no list.
    const of = (name: string) => rows.filter(row => row.name === name && row.childId === 1).map(row => [row.callRankMobile, row.callRankHome, row.callRankWork])
    expect([of('Onkel'), of('Nachbarin'), of('Patin'), of('Stiefpapa')]).toEqual([[[null, null, null]], [[null, null, null]], [[null, null, null]], [[null, null, 4]]])

    const columns = (sqlite.pragma('table_info(child_contacts)') as { name: string }[]).map(column => column.name)
    expect(columns).not.toContain('emergency_rank')
  })
})
