import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { createDb, migrateDb } from '../../server/db/client'
import { createRecipient, decryptFile } from '../../server/lib/backupCrypto.mjs'
import { clearBackupTemp, listNightlyBackups, nightlyProblems, runDailyBackup } from '../../server/services/backup'

const FAST = { logN: 12, r: 8, p: 1 }

function setUp() {
  const dir = mkdtempSync(join(tmpdir(), 'dienstplan-backup-'))
  const { db, sqlite } = createDb(join(dir, 'source', 'app.db'))
  migrateDb(db, 'server/db/migrations')
  const backups = join(dir, 'backups')
  mkdirSync(backups)
  return { dir, sqlite, backups }
}

describe('runDailyBackup', () => {
  it('creates one backup per day and keeps the newest 14', async () => {
    const { sqlite, backups } = setUp()

    const first = await runDailyBackup(sqlite, backups, '2026-10-05')
    expect(first).toBe(join(backups, 'app-2026-10-05.db'))
    expect(await runDailyBackup(sqlite, backups, '2026-10-05')).toBeNull()
    expect(readdirSync(backups).filter(name => name.endsWith('.tmp'))).toEqual([])

    for (let day = 1; day <= 20; day++) writeFileSync(join(backups, `app-2026-09-${String(day).padStart(2, '0')}.db`), '')
    await runDailyBackup(sqlite, backups, '2026-10-06')
    const files = readdirSync(backups).sort()
    expect(files).toHaveLength(14)
    expect(files.at(-1)).toBe('app-2026-10-06.db')
    expect(files[0]).toBe('app-2026-09-09.db')
    sqlite.close()
  })

  it('encrypts the backup once a Sicherungs-Passwort is set (app-JJJJ-MM-TT.sicherung), and it opens with the password', async () => {
    const { dir, sqlite, backups } = setUp()
    const { recipient, keys } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    const file = await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })
    expect(file).toBe(join(backups, 'app-2026-10-05.sicherung'))
    expect(readdirSync(backups)).toEqual(['app-2026-10-05.sicherung'])
    expect(readFileSync(file!).subarray(0, 8).toString('ascii')).toBe('DPSICHER')
    await decryptFile(file!, join(dir, 'restored.db'), keys)
    const restored = new Database(join(dir, 'restored.db'))
    expect(restored.pragma('integrity_check', { simple: true })).toBe('ok')
    expect(restored.prepare('select count(*) as n from users').get()).toEqual({ n: 0 })
    restored.close()
    // Once a day, whatever the name.
    expect(await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })).toBeNull()
    sqlite.close()
  })

  it('encrypts plain backups still lying there and deletes them (migration after the password)', async () => {
    const { sqlite, backups } = setUp()
    await runDailyBackup(sqlite, backups, '2026-10-04')
    await runDailyBackup(sqlite, backups, '2026-10-05')
    const { recipient } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    // Today's plain one is encrypted, so today counts as done.
    expect(await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })).toBeNull()
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-04.sicherung', 'app-2026-10-05.sicherung'])
    sqlite.close()
  })

  it('keeps 14 days with mixed names (plain before the password, encrypted after)', async () => {
    const { sqlite, backups } = setUp()
    const { recipient } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    await runDailyBackup(sqlite, backups, '2026-10-01')
    // Ten days of encrypted ones and ten old plain ones (as a stopped migration could leave them): sorted by day.
    for (let day = 11; day <= 20; day++) writeFileSync(join(backups, `app-2026-09-${day}.sicherung`), 'x')
    for (let day = 1; day <= 10; day++) writeFileSync(join(backups, `app-2026-09-${String(day).padStart(2, '0')}.db`), '')
    await runDailyBackup(sqlite, backups, '2026-10-02', { recipient })
    const backupsNow = await listNightlyBackups(backups)
    expect(backupsNow.map(backup => backup.date)).toEqual([
      '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15', '2026-09-16',
      '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20', '2026-10-01', '2026-10-02',
    ])
    // The plain ones were encrypted first (none plain left), so the 14 are all `.sicherung`.
    expect(backupsNow.every(backup => backup.encrypted)).toBe(true)
    sqlite.close()
  })

  it('keeps 14 days without a password too when encrypted ones lie there (password replaced, files left)', async () => {
    const { sqlite, backups } = setUp()
    for (let day = 1; day <= 9; day++) writeFileSync(join(backups, `app-2026-09-0${day}.sicherung`), 'x')
    for (let day = 10; day <= 19; day++) writeFileSync(join(backups, `app-2026-09-${day}.db`), '')
    await runDailyBackup(sqlite, backups, '2026-10-01')
    const left = readdirSync(backups).sort()
    expect(left).toHaveLength(14)
    expect(left[0]).toBe('app-2026-09-07.sicherung')
    expect(left.at(-1)).toBe('app-2026-10-01.db')
    sqlite.close()
  })

  it('removes what an interrupted run left behind and never leaves a plain copy next to an encrypted one', async () => {
    const { sqlite, backups } = setUp()
    for (const name of ['app-2026-10-04.db.tmp', 'app-2026-10-04.sicherung.part', 'app-2026-10-04.sicherung.plain.tmp', 'notizen.txt']) {
      writeFileSync(join(backups, name), 'x')
    }
    const { recipient } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-05.sicherung', 'notizen.txt'])
    sqlite.close()
  })

  it('makes a new backup of today when forced (after a forgotten password)', async () => {
    const { sqlite, backups } = setUp()
    const { recipient } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })
    const before = readFileSync(join(backups, 'app-2026-10-05.sicherung'))
    expect(await runDailyBackup(sqlite, backups, '2026-10-05', { recipient, force: true })).toBe(join(backups, 'app-2026-10-05.sicherung'))
    expect(readFileSync(join(backups, 'app-2026-10-05.sicherung')).equals(before)).toBe(false)
    expect(existsSync(join(backups, 'app-2026-10-05.db'))).toBe(false)
    sqlite.close()
  })
  it('writes today\'s encrypted backup first; an old plain file that cannot be encrypted is reported, not in the way', async () => {
    const { sqlite, backups } = setUp()
    await runDailyBackup(sqlite, backups, '2026-10-03')
    // A „file“ that cannot be read as one (a folder of that name).
    mkdirSync(join(backups, 'app-2026-10-04.db'))
    const { recipient } = await createRecipient('Tresor-Passwort-2026', { kdf: FAST })
    expect(await runDailyBackup(sqlite, backups, '2026-10-05', { recipient })).toBe(join(backups, 'app-2026-10-05.sicherung'))
    expect(readdirSync(backups).sort()).toEqual(['app-2026-10-03.sicherung', 'app-2026-10-04.db', 'app-2026-10-05.sicherung'])
    expect(nightlyProblems).toEqual([{ name: 'app-2026-10-04.db', reason: expect.stringMatching(/^E[A-Z]+$/) }])
    // A good run clears the list.
    rmSync(join(backups, 'app-2026-10-04.db'), { recursive: true })
    await runDailyBackup(sqlite, backups, '2026-10-06', { recipient })
    expect(nightlyProblems).toEqual([])
    sqlite.close()
  })

  it('empties the temporary folder of database copies at the start', async () => {
    const { dir } = setUp()
    const temp = join(dir, 'tmp')
    mkdirSync(temp)
    writeFileSync(join(temp, 'download-1.sicherung'), 'x')
    writeFileSync(join(temp, 'pruefung-1.db'), 'x')
    await clearBackupTemp(temp)
    expect(readdirSync(temp)).toEqual([])
  })
})
