// Types of backupCrypto.mjs (plain JavaScript, shared with scripts/backup-decrypt.mjs).
import type { KeyObject } from 'node:crypto'
import type { Readable } from 'node:stream'

export interface BackupKdf { logN: number; r: number; p: number }
/** What the server stores of a Sicherungs-Passwort: no secret. */
export interface BackupRecipient { publicKey: Buffer; salt: Buffer; kdf: BackupKdf }
export interface BackupKeyPair { privateKey: KeyObject; publicKey: Buffer }
export type DeriveSecret = (password: string, salt: Buffer, kdf: BackupKdf) => Promise<Buffer>
export type BackupCryptoErrorCode = 'not_a_backup' | 'unsupported_version' | 'wrong_password' | 'damaged'

export interface BackupHeader {
  raw: Buffer
  kdf: BackupKdf
  salt: Buffer
  recipient: BackupRecipient
  ephemeralKey: Buffer
  iv: Buffer
}

export declare const MAGIC: Buffer
export declare const FORMAT_VERSION: number
export declare const HEADER_LENGTH: number
export declare const TAG_LENGTH: number
export declare const DEFAULT_KDF: Readonly<BackupKdf>

export declare class BackupCryptoError extends Error {
  constructor(code: BackupCryptoErrorCode, message?: string)
  code: BackupCryptoErrorCode
}

export declare function validKdf(kdf: unknown): kdf is BackupKdf
export declare function scryptOptions(kdf: BackupKdf): { N: number; r: number; p: number; maxmem: number }
export declare function deriveSecret(password: string, salt: Buffer, kdf: BackupKdf): Promise<Buffer>
export declare function keyPairFromSecret(secret: Buffer): BackupKeyPair
export declare function createRecipient(
  password: string, options?: { kdf?: BackupKdf; derive?: DeriveSecret },
): Promise<{ recipient: BackupRecipient; keys: BackupKeyPair }>
export declare function unlockRecipient(
  password: string, recipient: BackupRecipient, options?: { derive?: DeriveSecret },
): Promise<BackupKeyPair | null>
export declare function sameKey(a: Uint8Array, b: Uint8Array): boolean
export declare function decodeHeader(bytes: Buffer): BackupHeader
export declare function encryptChunks(recipient: BackupRecipient): (source: AsyncIterable<Buffer>) => AsyncGenerator<Buffer>
export declare function readBackupHeader(file: string): Promise<BackupHeader & { size: number }>
export declare function keysForFile(file: string, password: string, options?: { derive?: DeriveSecret }): Promise<BackupKeyPair>
export declare function decryptChunks(file: string, keys: BackupKeyPair): Promise<AsyncGenerator<Buffer>>
export declare function writeAtomically(output: string, ...stages: Array<Readable | AsyncIterable<Buffer> | ((source: AsyncIterable<Buffer>) => AsyncIterable<Buffer>)>): Promise<void>
export declare function encryptFile(input: string, output: string, recipient: BackupRecipient): Promise<void>
export declare function decryptFile(input: string, output: string, keys: BackupKeyPair): Promise<void>
export declare function reencryptFile(input: string, output: string, keys: BackupKeyPair, recipient: BackupRecipient): Promise<void>
export declare function syncFile(file: string): Promise<void>
export declare function syncDirectory(dir: string): Promise<void>
