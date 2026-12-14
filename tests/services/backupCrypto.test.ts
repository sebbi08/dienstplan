import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  BackupCryptoError, DEFAULT_KDF, HEADER_LENGTH, TAG_LENGTH, createRecipient, decryptFile, encryptFile, keysForFile,
  readBackupHeader, reencryptFile, unlockRecipient, validKdf,
} from '../../server/lib/backupCrypto.mjs'

/**
 * The file format of an encrypted backup (server/lib/backupCrypto.mjs, shared with scripts/backup-decrypt.mjs): a round
 * trip, a wrong password told apart from a damaged file, and never a partial database left behind as a success.
 */
const FAST = { logN: 12, r: 8, p: 1 }
const PASSWORD = 'Tresor-Passwort-2026'

function folder() {
  return mkdtempSync(join(tmpdir(), 'dienstplan-crypto-'))
}

async function codeOf(run: Promise<unknown>): Promise<string | null> {
  try {
    await run
    return null
  }
  catch (error) {
    expect(error).toBeInstanceOf(BackupCryptoError)
    return (error as BackupCryptoError).code
  }
}

describe('backupCrypto', () => {
  it('encrypts and decrypts a file with the password alone (the default cost N = 2^17)', async () => {
    const dir = folder()
    const plain = join(dir, 'app.db')
    // More than one read chunk (64 KiB), so the stream really is a stream.
    const data = randomBytes(300_000)
    writeFileSync(plain, data)
    const { recipient } = await createRecipient(PASSWORD)
    expect(recipient.kdf).toEqual(DEFAULT_KDF)
    expect(recipient.publicKey).toHaveLength(32)
    expect(recipient.salt).toHaveLength(16)
    await encryptFile(plain, join(dir, 'app.sicherung'), recipient)
    const encrypted = readFileSync(join(dir, 'app.sicherung'))
    expect(encrypted.subarray(0, 8).toString('ascii')).toBe('DPSICHER')
    expect(encrypted.length).toBe(HEADER_LENGTH + data.length + TAG_LENGTH)
    expect(encrypted.includes(data.subarray(0, 64))).toBe(false)

    const keys = await keysForFile(join(dir, 'app.sicherung'), PASSWORD)
    await decryptFile(join(dir, 'app.sicherung'), join(dir, 'back.db'), keys)
    expect(readFileSync(join(dir, 'back.db')).equals(data)).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['app.db', 'app.sicherung', 'back.db'])
  }, 30_000)

  it('uses a fresh key per file: the same data twice gives two different files', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'a.db'), 'gleich')
    const { recipient } = await createRecipient(PASSWORD, { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, '1.sicherung'), recipient)
    await encryptFile(join(dir, 'a.db'), join(dir, '2.sicherung'), recipient)
    expect(readFileSync(join(dir, '1.sicherung')).equals(readFileSync(join(dir, '2.sicherung')))).toBe(false)
    // Both carry the same salt and public key (the password's), so the password opens both.
    const [one, two] = await Promise.all([readBackupHeader(join(dir, '1.sicherung')), readBackupHeader(join(dir, '2.sicherung'))])
    expect(one.recipient.publicKey.equals(two.recipient.publicKey)).toBe(true)
    expect(one.ephemeralKey.equals(two.ephemeralKey)).toBe(false)
  })

  it('refuses a wrong password clearly and writes nothing', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'a.db'), randomBytes(1000))
    const { recipient } = await createRecipient(PASSWORD, { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), recipient)
    expect(await codeOf(keysForFile(join(dir, 'a.sicherung'), 'falsches-Passwort-123'))).toBe('wrong_password')
    expect(await unlockRecipient('falsches-Passwort-123', recipient)).toBeNull()
    // Keys of another password do not open it either.
    const other = await createRecipient('anderes-Passwort-99', { kdf: FAST })
    expect(await codeOf(decryptFile(join(dir, 'a.sicherung'), join(dir, 'out.db'), other.keys))).toBe('wrong_password')
    expect(existsSync(join(dir, 'out.db'))).toBe(false)
  })

  it('treats the password\'s characters alike however they were typed (NFC)', async () => {
    const { recipient } = await createRecipient('Bärenhöhle-2026', { kdf: FAST })
    expect(await unlockRecipient('Bärenhöhle-2026', recipient)).not.toBeNull()
  })

  it('refuses a truncated file and leaves no partial database behind', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'a.db'), randomBytes(200_000))
    const { recipient, keys } = await createRecipient(PASSWORD, { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), recipient)
    truncateSync(join(dir, 'a.sicherung'), statSync(join(dir, 'a.sicherung')).size - 5000)
    expect(await codeOf(decryptFile(join(dir, 'a.sicherung'), join(dir, 'out.db'), keys))).toBe('damaged')
    expect(readdirSync(dir).sort()).toEqual(['a.db', 'a.sicherung'])
    // Cut inside the header: still a clear error.
    truncateSync(join(dir, 'a.sicherung'), 50)
    expect(await codeOf(keysForFile(join(dir, 'a.sicherung'), PASSWORD))).toBe('damaged')
  })

  it('refuses a changed byte in the data, the tag or the header', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'a.db'), randomBytes(100_000))
    const { recipient, keys } = await createRecipient(PASSWORD, { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), recipient)
    const original = readFileSync(join(dir, 'a.sicherung'))
    // Data, tag, IV, ephemeral key – each one flipped bit makes the file unusable.
    for (const offset of [HEADER_LENGTH + 10, original.length - 3, 95, 70]) {
      const changed = Buffer.from(original)
      changed[offset] = changed[offset]! ^ 1
      writeFileSync(join(dir, 'b.sicherung'), changed)
      expect(await codeOf(decryptFile(join(dir, 'b.sicherung'), join(dir, 'out.db'), keys)), String(offset)).toBe('damaged')
      expect(existsSync(join(dir, 'out.db'))).toBe(false)
      expect(existsSync(join(dir, 'out.db.part'))).toBe(false)
    }
  })

  it('tells a file that is no encrypted backup (a plain SQLite file) and an unknown version', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'plain.db'), 'SQLite format 3\0 und mehr')
    expect(await codeOf(keysForFile(join(dir, 'plain.db'), PASSWORD))).toBe('not_a_backup')
    const { recipient } = await createRecipient(PASSWORD, { kdf: FAST })
    writeFileSync(join(dir, 'a.db'), 'x')
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), recipient)
    const changed = readFileSync(join(dir, 'a.sicherung'))
    changed[8] = 2
    writeFileSync(join(dir, 'v2.sicherung'), changed)
    expect(await codeOf(keysForFile(join(dir, 'v2.sicherung'), PASSWORD))).toBe('unsupported_version')
    // scrypt parameters that would make the computer work for minutes are refused, not tried.
    changed[8] = 1
    changed[9] = 30
    writeFileSync(join(dir, 'slow.sicherung'), changed)
    expect(await codeOf(keysForFile(join(dir, 'slow.sicherung'), PASSWORD))).toBe('unsupported_version')
  })

  it('encrypts an empty file too', async () => {
    const dir = folder()
    writeFileSync(join(dir, 'a.db'), '')
    const { recipient, keys } = await createRecipient(PASSWORD, { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), recipient)
    await decryptFile(join(dir, 'a.sicherung'), join(dir, 'out.db'), keys)
    expect(readFileSync(join(dir, 'out.db'))).toHaveLength(0)
  })

  it('re-encrypts for a new password: the old one no longer opens it, the new one does', async () => {
    const dir = folder()
    const data = randomBytes(150_000)
    writeFileSync(join(dir, 'a.db'), data)
    const old = await createRecipient(PASSWORD, { kdf: FAST })
    const next = await createRecipient('neues-Passwort-2027', { kdf: FAST })
    await encryptFile(join(dir, 'a.db'), join(dir, 'a.sicherung'), old.recipient)
    await reencryptFile(join(dir, 'a.sicherung'), join(dir, 'a.sicherung'), old.keys, next.recipient)
    expect(await codeOf(keysForFile(join(dir, 'a.sicherung'), PASSWORD))).toBe('wrong_password')
    await decryptFile(join(dir, 'a.sicherung'), join(dir, 'out.db'), await keysForFile(join(dir, 'a.sicherung'), 'neues-Passwort-2027'))
    expect(readFileSync(join(dir, 'out.db')).equals(data)).toBe(true)
    // A damaged source is not re-encrypted: the file stays as it was.
    const damaged = readFileSync(join(dir, 'a.sicherung'))
    damaged[HEADER_LENGTH + 1] = damaged[HEADER_LENGTH + 1]! ^ 1
    writeFileSync(join(dir, 'a.sicherung'), damaged)
    expect(await codeOf(reencryptFile(join(dir, 'a.sicherung'), join(dir, 'a.sicherung'), next.keys, old.recipient))).toBe('damaged')
    expect(readFileSync(join(dir, 'a.sicherung')).equals(damaged)).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['a.db', 'a.sicherung', 'out.db'])
  })

  it('accepts only scrypt costs a server can afford (memory 128·N·r up to 256 MiB, p up to 4) from a file header', () => {
    expect(validKdf(DEFAULT_KDF)).toBe(true)
    expect(validKdf({ logN: 18, r: 8, p: 1 })).toBe(true)
    expect(validKdf({ logN: 19, r: 8, p: 1 })).toBe(false)
    expect(validKdf({ logN: 17, r: 16, p: 1 })).toBe(true)
    expect(validKdf({ logN: 17, r: 32, p: 1 })).toBe(false)
    expect(validKdf({ logN: 17, r: 8, p: 4 })).toBe(true)
    expect(validKdf({ logN: 17, r: 8, p: 5 })).toBe(false)
  })
})
