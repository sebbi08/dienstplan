// „Sicherungen verschlüsselt“: the long work on backup files, in a worker thread (server/services/backupJobs.ts starts
// it), so the server goes on answering meanwhile – tablets stamping, the plan, the sign-in. Plain JavaScript beside
// backupCrypto.mjs; the Dockerfile copies both into the runtime image (the server's bundle cannot hold a worker file).
//
// workerData:
//   steps      [{ kind: 'encrypt', input, output } – encrypts a plain backup for `recipient`, then deletes the plain file
//               { kind: 'reencrypt', file, key }  – re-encrypts in place from keys[key] to `recipient`
//               { kind: 'delete', file }
//               { kind: 'check', file, temp, key } – decrypts with keys[key] to `temp`, PRAGMA integrity_check, deletes]
//   keys       X25519 key pairs ({ privateKey: KeyObject, publicKey })
//   recipient  { publicKey, salt, kdf } the files are (re-)encrypted for
//   sqliteModule  the resolved path of better-sqlite3 (only for 'check')
// Messages to the parent: { type: 'progress', index, done, total, failure: { name, reason } | null } per step, then
// { type: 'done', checks }.
// One failing step is reported and the others go on.
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { decryptFile, encryptFile, reencryptFile, syncDirectory } from './backupCrypto.mjs'

const bytes = value => Buffer.from(value)
const { steps, sqliteModule } = workerData
const keys = (workerData.keys ?? []).map(pair => ({ privateKey: pair.privateKey, publicKey: bytes(pair.publicKey) }))
const recipient = workerData.recipient
  ? { publicKey: bytes(workerData.recipient.publicKey), salt: bytes(workerData.recipient.salt), kdf: workerData.recipient.kdf }
  : null

/** Whether a decrypted copy opens and is intact (PRAGMA integrity_check, in this thread). */
function intact(file) {
  const Database = createRequire(import.meta.url)(sqliteModule)
  const db = new Database(file, { fileMustExist: true })
  try {
    return db.pragma('integrity_check', { simple: true }) === 'ok'
  }
  finally {
    db.close()
  }
}

async function run(step) {
  if (step.kind === 'encrypt') {
    await encryptFile(step.input, step.output, recipient)
    await rm(step.input)
    return null
  }
  if (step.kind === 'reencrypt') return reencryptFile(step.file, step.file, keys[step.key], recipient).then(() => null)
  if (step.kind === 'delete') return rm(step.file, { force: true }).then(() => null)
  // 'check'
  try {
    await decryptFile(step.file, step.temp, keys[step.key])
    return intact(step.temp)
  }
  catch {
    return false
  }
  finally {
    for (const leftover of [step.temp, `${step.temp}-wal`, `${step.temp}-shm`]) await rm(leftover, { force: true })
  }
}

const checks = []
let done = 0
for (const step of steps) {
  let failure = null
  try {
    const checked = await run(step)
    if (checked !== null) checks.push({ file: step.file, readable: checked })
  }
  catch (error) {
    failure = { name: basename(step.file ?? step.input), reason: error?.code ?? error?.message ?? 'unknown' }
  }
  done++
  parentPort.postMessage({ type: 'progress', index: done - 1, done, total: steps.length, failure })
}
const folders = new Set(steps.filter(step => step.kind === 'delete').map(step => step.file.replace(/[\\/][^\\/]*$/, '')))
for (const folder of folders) await syncDirectory(folder)
parentPort.postMessage({ type: 'done', checks })
