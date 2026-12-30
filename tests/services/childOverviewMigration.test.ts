import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { describe, expect, it } from 'vitest'
import { overviewColumns } from '../../app/utils/childrenOverview'
import { createDb, migrateDb } from '../../server/db/client'
import { childrenOverview } from '../../server/services/children'
import { addUser, asChildViewer } from '../helpers/fixtures'
import { insertOverviewSample, SAMPLE_NOW, SAMPLE_TODAY } from '../helpers/overviewSample'

const MIGRATIONS = 'server/db/migrations'

/** A database as the version before 0111 left it (the fixed consent columns and sheets). */
function databaseBefore0111() {
  const folder = mkdtempSync(join(tmpdir(), 'dienstplan-migrations-'))
  mkdirSync(join(folder, 'meta'))
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.filter(entry => entry.tag.slice(0, 4) <= '0110')
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  for (const entry of journal.entries) copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(folder, `${entry.tag}.sql`))
  const { db, sqlite } = createDb(':memory:')
  migrate(db as Parameters<typeof migrate>[0], { migrationsFolder: folder })
  rmSync(folder, { recursive: true, force: true })
  return { db, sqlite }
}

type Cell = { lines: { text: string; details: string[]; danger: boolean }[] }
type Overview = Record<string, { sheets: { name: string; columns: { cells: Cell[] }[] }[] }>
/** The two sheets with „Anrufen als Nr.“, which counts per phone since 0194 (compared by what they say, below). */
const PHONE_SHEETS = ['Anruf-Reihenfolge', 'Telefonnummern']
const withoutPhones = (overview: Overview) => Object.fromEntries(Object.entries(overview)
  .map(([facility, value]) => [facility, { ...value, sheets: value.sheets.filter(sheet => !PHONE_SHEETS.includes(sheet.name)) }]))
/** Per child the persons of a sheet with each number, person by person: „Anna Amsel (Mutter): mobil 0170 1“; mobil, privat, Arbeit. */
const numbersOf = (overview: Overview, facility: string, name: string) => {
  const { columns } = overview[facility]!.sheets.find(sheet => sheet.name === name)!
  const place = (detail: string) => ['mobil', 'privat', 'Arbeit'].indexOf(detail.split(' ')[0]!)
  return (columns[0]?.cells ?? []).map((_, child) => columns.flatMap(column => column.cells[child]!.lines ?? []).flatMap(line =>
    line.details.map(detail => detail.replace(/^\d+\. /, '')).sort((a, b) => place(a) - place(b)).map(detail => `${line.text}: ${detail}`)))
}

describe('the children overview after the migration to the facility\'s own questions and tabs', () => {
  it('renders exactly the tabs, columns and cells of the fixed sheets before, in every facility', () => {
    // Rendered with the fixed sheets (OVERVIEW_SHEETS) and the fixed consent columns from the same sample, before 0111.
    const before = JSON.parse(readFileSync('tests/fixtures/children-overview-before.json', 'utf8')) as Record<string, unknown>
    const { db, sqlite } = databaseBefore0111()
    insertOverviewSample(sqlite)
    migrateDb(db, MIGRATIONS)
    const after: Record<string, unknown> = {}
    for (const facility of [1, 2, 3]) {
      const viewer = asChildViewer(addUser(db, `leitung${facility}`, 'admin', null, facility))
      const dto = childrenOverview(db, viewer, SAMPLE_TODAY, SAMPLE_NOW)
      expect(dto.sheets.at(-1)).toMatchObject({
        name: 'Beobachtungen', columns: [{ type: 'field', key: 'lastForm' }, { type: 'field', key: 'allForms' }, { type: 'field', key: 'formCount' }],
      })
      expect(dto.sheets.filter(sheet => sheet.name === 'Beobachtungen')).toHaveLength(1)
      after[facility] = {
        children: dto.children.map(row => `${row.lastName}, ${row.firstName}`),
        // „Beobachtungen“ (0163) is appended after the eight tabs of before (checked above).
        sheets: dto.sheets.filter(sheet => sheet.name !== 'Beobachtungen').map(sheet => ({
          name: sheet.name,
          columns: overviewColumns(sheet.columns, dto.children, { questions: dto.questions, groups: dto.groups }).map(column => ({
            // „und E-Mail“ in the phone heads came with 0187 (the sample has no addresses, so the cells are as before).
            label: column.label, title: column.title.replace(/ und E-Mail$/, ''), wide: column.wide ?? false, cells: dto.children.map(row => column.cell(row)),
          })),
        })),
      }
    }
    expect(withoutPhones(after as Overview)).toEqual(withoutPhones(before as Overview))
    // The same persons with the same numbers in the same order as before.
    for (const facility of ['1', '2', '3']) {
      for (const sheet of PHONE_SHEETS) {
        expect(numbersOf(after as Overview, facility, sheet), `${facility} ${sheet}`).toEqual(numbersOf(before as Overview, facility, sheet))
      }
    }
    expect(numbersOf(after as Overview, '1', 'Anruf-Reihenfolge')[0]).toEqual([
      'Anna Amsel (Mutter): mobil 0170 1', 'Max Amsel (Vater): privat 0711 1', 'Max Amsel (Vater): Arbeit 0711 9', 'Opa Otto (Opa): mobil 0171 2',
    ])
    // The sample really covers yes, no and open in the consent columns.
    const cells = JSON.stringify(before)
    for (const value of ['"value":true', '"value":false', '"value":null']) expect(cells.replaceAll(/\s/g, '')).toContain(value)
  })
})
