// „Sicherungen verschlüsselt“: the file format of an encrypted backup (`*.sicherung`), with node:crypto only.
//
// Plain JavaScript without dependencies, so that the server (server/services/backupEncryption.ts) and the operator's
// restore script (scripts/backup-decrypt.mjs, run with plain `node` inside the container) share the very same code. The
// Dockerfile copies this file next to the script into the runtime image.
//
// Scheme (the server never stores the password):
//   password ─ scrypt (N = 2^17, r = 8, p = 1, random 16-byte salt) → 32 bytes = X25519 private key → public key.
//   The settings keep only the public key, the salt and the scrypt parameters. Each backup gets a fresh (ephemeral)
//   X25519 key pair; ECDH(ephemeral private, stored public) → HKDF-SHA256 (salt: ephemeral public ‖ recipient public,
//   info „Dienstplan Sicherung v1“) → AES-256-GCM key. Decrypting needs only the file and the password.
//
// File layout (version 1), all numbers single bytes:
//   offset  0  8 bytes  magic „DPSICHER“
//   offset  8  1 byte   format version (1)
//   offset  9  3 bytes  scrypt log2(N), r, p
//   offset 12 16 bytes  scrypt salt
//   offset 28 32 bytes  recipient public key (X25519, raw) – lets a wrong password be told apart from a damaged file
//   offset 60 32 bytes  ephemeral public key (X25519, raw)
//   offset 92 12 bytes  AES-GCM IV
//   offset 104 …        ciphertext (the SQLite file, streamed through AES-256-GCM; the whole header is its AAD)
//   last 16 bytes       GCM tag
// One tag over the whole file: decryption writes to a temporary file and renames it only after the tag was verified,
// so a truncated or altered file never leaves a partial database behind as a success.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'

export const MAGIC = Buffer.from('DPSICHER', 'ascii')
export const FORMAT_VERSION = 1
export const HEADER_LENGTH = 104
export const TAG_LENGTH = 16
const SALT_LENGTH = 16
const KEY_LENGTH = 32
const IV_LENGTH = 12
const HKDF_INFO = Buffer.from('Dienstplan Sicherung v1', 'utf8')
/** PKCS#8 DER prefix of a raw X25519 private key (RFC 8410). */
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')

/** scrypt's cost for the Sicherungs-Passwort: N = 2^17, r = 8, p = 1 (as the login passwords). */
export const DEFAULT_KDF = Object.freeze({ logN: 17, r: 8, p: 1 })

/** What went wrong, as a code the server and the script turn into a German text. */
export class BackupCryptoError extends Error {
  /** @param {'not_a_backup' | 'unsupported_version' | 'wrong_password' | 'damaged'} code */
  constructor(code, message = code) {
    super(message)
    this.name = 'BackupCryptoError'
    this.code = code
  }
}

/** scrypt may use at most this much memory (128 · N · r bytes); the default needs 128 MiB. */
const MAX_KDF_MEMORY = 256 * 1024 * 1024

/**
 * scrypt parameters read from a file (a planted one, too) must not stall the computer or exhaust its memory: at most
 * MAX_KDF_MEMORY and p ≤ 4, so one derivation takes at most a few seconds.
 */
export function validKdf(kdf) {
  return Number.isInteger(kdf?.logN) && kdf.logN >= 10 && kdf.logN <= 20
    && Number.isInteger(kdf.r) && kdf.r >= 1 && kdf.r <= 32 && Number.isInteger(kdf.p) && kdf.p >= 1 && kdf.p <= 4
    && 128 * 2 ** kdf.logN * kdf.r <= MAX_KDF_MEMORY
}

/** Node refuses scrypt above 32 MiB by default: the limit is set per call (128 · N · r bytes, with room to spare). */
export function scryptOptions(kdf) {
  return { N: 2 ** kdf.logN, r: kdf.r, p: kdf.p, maxmem: 128 * 2 ** kdf.logN * kdf.r * 2 }
}

/**
 * The 32 secret bytes of a password (scrypt in Node's thread pool). The server passes its own function instead (the
 * same scrypt, in its queue for password-cost work). The callers normalise the password first (passwordText).
 */
export function deriveSecret(password, salt, kdf) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, scryptOptions(kdf), (error, key) => (error ? reject(error) : resolve(key)))
  })
}

/** The X25519 key pair of 32 secret bytes: { privateKey: KeyObject, publicKey: Buffer (32 raw bytes) }. */
export function keyPairFromSecret(secret) {
  const privateKey = createPrivateKey({ key: Buffer.concat([X25519_PKCS8_PREFIX, secret]), format: 'der', type: 'pkcs8' })
  return { privateKey, publicKey: rawPublicKey(createPublicKey(privateKey)) }
}

function rawPublicKey(keyObject) {
  return Buffer.from(keyObject.export({ format: 'jwk' }).x, 'base64url')
}

function publicKeyObject(raw) {
  return createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: Buffer.from(raw).toString('base64url') }, format: 'jwk' })
}

/** The same characters typed on another computer (an „ä“ as one or as two code points) give the same key. */
function passwordText(password) {
  return String(password).normalize('NFC')
}

/**
 * A new Sicherungs-Passwort: a fresh salt, the key derived from it. Returns what the server stores (`recipient`: public
 * key, salt, scrypt parameters – no secret) and the key pair (for re-encrypting right away, never stored).
 */
export async function createRecipient(password, { kdf = DEFAULT_KDF, derive = deriveSecret } = {}) {
  const salt = randomBytes(SALT_LENGTH)
  const keys = keyPairFromSecret(await derive(passwordText(password), salt, kdf))
  return { recipient: { publicKey: keys.publicKey, salt, kdf: { logN: kdf.logN, r: kdf.r, p: kdf.p } }, keys }
}

/** The key pair of a password for a stored recipient; null when the password is not the one (wrong password). */
export async function unlockRecipient(password, recipient, { derive = deriveSecret } = {}) {
  if (!validKdf(recipient.kdf)) throw new BackupCryptoError('unsupported_version')
  const keys = keyPairFromSecret(await derive(passwordText(password), Buffer.from(recipient.salt), recipient.kdf))
  return sameKey(keys.publicKey, recipient.publicKey) ? keys : null
}

export function sameKey(a, b) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function encodeHeader({ kdf, salt, recipientKey, ephemeralKey, iv }) {
  const header = Buffer.alloc(HEADER_LENGTH)
  MAGIC.copy(header, 0)
  header[8] = FORMAT_VERSION
  header[9] = kdf.logN
  header[10] = kdf.r
  header[11] = kdf.p
  Buffer.from(salt).copy(header, 12)
  Buffer.from(recipientKey).copy(header, 28)
  Buffer.from(ephemeralKey).copy(header, 60)
  Buffer.from(iv).copy(header, 92)
  return header
}

/**
 * The header of a file's first HEADER_LENGTH bytes: { raw, kdf, salt, recipient: { publicKey, salt, kdf }, ephemeralKey,
 * iv }. not_a_backup without the magic, unsupported_version for another version or unusable scrypt parameters.
 */
export function decodeHeader(bytes) {
  if (bytes.length < MAGIC.length || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupCryptoError('not_a_backup')
  if (bytes.length < HEADER_LENGTH) throw new BackupCryptoError('damaged')
  if (bytes[8] !== FORMAT_VERSION) throw new BackupCryptoError('unsupported_version')
  const kdf = { logN: bytes[9], r: bytes[10], p: bytes[11] }
  if (!validKdf(kdf)) throw new BackupCryptoError('unsupported_version')
  const raw = Buffer.from(bytes.subarray(0, HEADER_LENGTH))
  const salt = raw.subarray(12, 28)
  return {
    raw, kdf, salt,
    recipient: { publicKey: raw.subarray(28, 60), salt, kdf },
    ephemeralKey: raw.subarray(60, 92),
    iv: raw.subarray(92, 104),
  }
}

function aesKey(sharedSecret, ephemeralKey, recipientKey) {
  return Buffer.from(hkdfSync('sha256', sharedSecret, Buffer.concat([ephemeralKey, recipientKey]), HKDF_INFO, KEY_LENGTH))
}

/** The encrypted file's bytes for a stream of plain bytes: header, ciphertext, tag (an async generator for pipeline). */
export function encryptChunks(recipient) {
  return async function* (source) {
    const ephemeral = generateKeyPairSync('x25519')
    const ephemeralKey = rawPublicKey(ephemeral.publicKey)
    const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: publicKeyObject(recipient.publicKey) })
    const iv = randomBytes(IV_LENGTH)
    const header = encodeHeader({ kdf: recipient.kdf, salt: recipient.salt, recipientKey: recipient.publicKey, ephemeralKey, iv })
    const cipher = createCipheriv('aes-256-gcm', aesKey(shared, ephemeralKey, Buffer.from(recipient.publicKey)), iv)
    cipher.setAAD(header)
    yield header
    for await (const chunk of source) {
      const out = cipher.update(chunk)
      if (out.length) yield out
    }
    const last = cipher.final()
    if (last.length) yield last
    yield cipher.getAuthTag()
  }
}

/** Reads the header of an encrypted file (not_a_backup, unsupported_version, damaged when too short). */
export async function readBackupHeader(file) {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const bytes = Buffer.alloc(Math.min(size, HEADER_LENGTH))
    if (bytes.length) await handle.read(bytes, 0, bytes.length, 0)
    const header = decodeHeader(bytes)
    if (size < HEADER_LENGTH + TAG_LENGTH) throw new BackupCryptoError('damaged')
    return { ...header, size }
  }
  finally {
    await handle.close()
  }
}

/**
 * The key pair that opens a file: the password's (derived with the file's own salt and parameters) when it is the
 * file's; wrong_password otherwise. `keys` already known (the server re-encrypting) are checked against the file instead.
 */
export async function keysForFile(file, password, { derive = deriveSecret } = {}) {
  const header = await readBackupHeader(file)
  const keys = await unlockRecipient(password, header.recipient, { derive })
  if (!keys) throw new BackupCryptoError('wrong_password')
  return keys
}

/**
 * The plain bytes of an encrypted file, as an async iterable (a source for pipeline). The GCM tag is checked at the end:
 * a truncated or altered file throws `damaged` there – the consumer must not use what it wrote before that.
 */
export async function decryptChunks(file, keys) {
  const header = await readBackupHeader(file)
  if (!sameKey(header.recipient.publicKey, keys.publicKey)) throw new BackupCryptoError('wrong_password')
  const handle = await open(file, 'r')
  const tag = Buffer.alloc(TAG_LENGTH)
  try {
    await handle.read(tag, 0, TAG_LENGTH, header.size - TAG_LENGTH)
  }
  finally {
    await handle.close()
  }
  let decipher
  try {
    const shared = diffieHellman({ privateKey: keys.privateKey, publicKey: publicKeyObject(header.ephemeralKey) })
    decipher = createDecipheriv('aes-256-gcm', aesKey(shared, header.ephemeralKey, header.recipient.publicKey), header.iv)
  }
  catch {
    throw new BackupCryptoError('damaged')
  }
  decipher.setAAD(header.raw)
  decipher.setAuthTag(tag)
  const end = header.size - TAG_LENGTH - 1
  return (async function* () {
    const source = end >= HEADER_LENGTH ? createReadStream(file, { start: HEADER_LENGTH, end }) : []
    for await (const chunk of source) {
      const out = decipher.update(chunk)
      if (out.length) yield out
    }
    let last
    try {
      last = decipher.final()
    }
    catch {
      throw new BackupCryptoError('damaged')
    }
    if (last.length) yield last
  })()
}

/** Writes a file's data to the disk (fsync). */
export async function syncFile(file) {
  const handle = await open(file, 'r+')
  try {
    await handle.sync()
  }
  finally {
    await handle.close()
  }
}

/** Writes a folder's entries (a rename, a new file) to the disk; best effort – Windows cannot open a folder for that. */
export async function syncDirectory(dir) {
  let handle
  try {
    handle = await open(dir, 'r')
    await handle.sync()
  }
  catch {
    // EISDIR/EPERM on Windows: nothing to do there.
  }
  finally {
    await handle?.close()
  }
}

/**
 * Writes `output` from the stages (a pipeline) via `<output>.part`, renamed only when everything – a GCM tag included –
 * went through; on any error the partial file is removed and the error passed on. An existing `output` is replaced.
 * The file's data reaches the disk before the rename, and the rename before the function returns (fsync of the file and
 * of the folder): a caller that deletes the source afterwards never loses it to a power cut.
 */
export async function writeAtomically(output, ...stages) {
  const partial = `${output}.part`
  try {
    await pipeline(...stages, createWriteStream(partial, { mode: 0o600 }))
    await syncFile(partial)
    await rename(partial, output)
    await syncDirectory(dirname(output))
  }
  catch (error) {
    await rm(partial, { force: true })
    throw error
  }
}

/** Encrypts the plain file `input` for the recipient into `output`. */
export async function encryptFile(input, output, recipient) {
  await writeAtomically(output, createReadStream(input), encryptChunks(recipient))
}

/** Decrypts `input` with the key pair into `output` (the plain SQLite file); nothing is left behind on an error. */
export async function decryptFile(input, output, keys) {
  await writeAtomically(output, await decryptChunks(input, keys))
}

/** Decrypts `input` with `keys` and encrypts it again for another recipient (a new password) into `output`. */
export async function reencryptFile(input, output, keys, recipient) {
  await writeAtomically(output, await decryptChunks(input, keys), encryptChunks(recipient))
}
