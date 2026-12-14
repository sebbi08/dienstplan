import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createRecipient, encryptFile } from '../../server/lib/backupCrypto.mjs'
import { typeKeys } from '../../scripts/backup-decrypt.mjs'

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

    // A folder that is not there: a plain message, no stack trace.
    const missing = run([join(dir, 'app.sicherung'), join(dir, 'gibt-es-nicht', 'out.db')], PASSWORD)
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('Konnte nicht schreiben:')
    expect(missing.stderr).toContain('(ENOENT)')
    expect(missing.stderr).not.toContain('    at ')
  }, 60_000)

  it('imports only node: modules and the shared crypto module (both copied into the container image)', () => {
    const imports = [...readFileSync(SCRIPT, 'utf8').matchAll(/^import .* from '([^']+)'/gm)].map(match => match[1])
    expect(imports.every(name => name!.startsWith('node:') || name === '../server/lib/backupCrypto.mjs')).toBe(true)
    const crypto = readFileSync(join(process.cwd(), 'server', 'lib', 'backupCrypto.mjs'), 'utf8')
    expect([...crypto.matchAll(/^import .* from '([^']+)'/gm)].every(match => match[1]!.startsWith('node:'))).toBe(true)
    const dockerfile = readFileSync(join(process.cwd(), 'Dockerfile'), 'utf8').replace(/\r\n/g, '\n')
    expect(dockerfile).toContain('COPY --from=build /app/scripts/backup-decrypt.mjs ./scripts/backup-decrypt.mjs')
    expect(dockerfile).toContain('COPY --from=build /app/server/lib/backupCrypto.mjs ./server/lib/backupCrypto.mjs')
    // The server's worker thread of the backup jobs, beside them (found from the working directory /app).
    expect(dockerfile).toContain('COPY --from=build /app/server/lib/backupWorker.mjs ./server/lib/backupWorker.mjs')
    const worker = readFileSync(join(process.cwd(), 'server', 'lib', 'backupWorker.mjs'), 'utf8')
    expect([...worker.matchAll(/^import .* from '([^']+)'/gm)].every(match => match[1]!.startsWith('node:') || match[1] === './backupCrypto.mjs')).toBe(true)
  })

  it('reads the typed password without echo: arrow keys and other escape sequences are ignored, Strg+D ends it', () => {
    expect(typeKeys('', 'geheim')).toEqual({ typed: 'geheim', done: false, abort: false })
    // Arrow left, Pos1, Entf (escape sequences) leave no trace; Backspace removes one character (also ä).
    expect(typeKeys('geheim', '\u001b[D\u001b[H\u001b[3~\u001bOA')).toEqual({ typed: 'geheim', done: false, abort: false })
    expect(typeKeys('geheimä', '\u007f')).toEqual({ typed: 'geheim', done: false, abort: false })
    expect(typeKeys('geheim', '!\r')).toEqual({ typed: 'geheim!', done: true, abort: false })
    expect(typeKeys('geheim', '\u0004')).toEqual({ typed: 'geheim', done: true, abort: false })
    expect(typeKeys('geheim', '\u0003')).toEqual({ typed: '', done: true, abort: true })
    // Other control characters (Tab, Strg+A) are not part of a password.
    expect(typeKeys('', 'a\tb\u0001c')).toEqual({ typed: 'abc', done: false, abort: false })
  })
})
