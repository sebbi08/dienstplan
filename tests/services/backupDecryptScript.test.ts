import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createRecipient, encryptFile } from '../../server/lib/backupCrypto.mjs'

/**
 * scripts/backup-decrypt.mjs, the operator's restore step (docs/BETRIEB.md § 6): run with plain `node` as in the
 * container – no build, no dependencies – it opens a file the server encrypted (same module) with the password from
 * BACKUP_PASSWORD, and refuses a wrong password, a damaged file and an existing target with a German message.
 */
const SCRIPT = join(process.cwd(), 'scripts', 'backup-decrypt.mjs')
const PASSWORD = 'Tresor-Passwort-2026'

function run(args: string[], password: string) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...process.env, BACKUP_PASSWORD: password }, encoding: 'utf8' })
}

describe('scripts/backup-decrypt.mjs', () => {
  it('decrypts what the server encrypted, and refuses clearly otherwise', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dienstplan-entschluesseln-'))
    const data = randomBytes(100_000)
    writeFileSync(join(dir, 'app.db'), data)
    const { recipient } = await createRecipient(PASSWORD, { kdf: { logN: 12, r: 8, p: 1 } })
    await encryptFile(join(dir, 'app.db'), join(dir, 'app.sicherung'), recipient)

    const wrong = run([join(dir, 'app.sicherung'), join(dir, 'out.db')], 'falsches-Passwort-1')
    expect(wrong.status).toBe(1)
    expect(wrong.stderr).toContain('Das Passwort ist falsch.')
    expect(existsSync(join(dir, 'out.db'))).toBe(false)

    const right = run([join(dir, 'app.sicherung'), join(dir, 'out.db')], PASSWORD)
    expect(right.status, right.stderr).toBe(0)
    expect(readFileSync(join(dir, 'out.db')).equals(data)).toBe(true)

    const again = run([join(dir, 'app.sicherung'), join(dir, 'out.db')], PASSWORD)
    expect(again.status).toBe(2)
    expect(again.stderr).toContain('gibt es schon')

    const cut = readFileSync(join(dir, 'app.sicherung')).subarray(0, 50_000)
    writeFileSync(join(dir, 'cut.sicherung'), cut)
    const damaged = run([join(dir, 'cut.sicherung'), join(dir, 'cut.db')], PASSWORD)
    expect(damaged.status).toBe(1)
    expect(damaged.stderr).toContain('beschädigt oder unvollständig')
    expect(existsSync(join(dir, 'cut.db'))).toBe(false)

    const plain = run([join(dir, 'app.db'), join(dir, 'plain.db')], PASSWORD)
    expect(plain.status).toBe(1)
    expect(plain.stderr).toContain('nicht verschlüsselt')

    expect(run([], PASSWORD).status).toBe(2)
  }, 60_000)

  it('imports only node: modules and the shared crypto module (both copied into the container image)', () => {
    const imports = [...readFileSync(SCRIPT, 'utf8').matchAll(/^import .* from '([^']+)'/gm)].map(match => match[1])
    expect(imports.every(name => name!.startsWith('node:') || name === '../server/lib/backupCrypto.mjs')).toBe(true)
    const crypto = readFileSync(join(process.cwd(), 'server', 'lib', 'backupCrypto.mjs'), 'utf8')
    expect([...crypto.matchAll(/^import .* from '([^']+)'/gm)].every(match => match[1]!.startsWith('node:'))).toBe(true)
    const dockerfile = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8').replace(/\r\n/g, '\n')
    expect(dockerfile).toContain('COPY --from=build /app/scripts/backup-decrypt.mjs ./scripts/backup-decrypt.mjs')
    expect(dockerfile).toContain('COPY --from=build /app/server/lib/backupCrypto.mjs ./server/lib/backupCrypto.mjs')
  })
})
