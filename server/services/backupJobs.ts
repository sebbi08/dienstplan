import { existsSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import type { BackupJobDto, BackupJobKind, BackupPasswordResultDto, BackupProblemDto } from '../../shared/types/api'
import type { BackupKeyPair, BackupRecipient } from '../lib/backupCrypto.mjs'
import { ServiceError } from '../lib/errors'
import { exclusiveBackupWork } from './backup'

/**
 * The background jobs of the Sicherungs-Passwort (server/services/backupEncryption.ts): the route starts one and
 * answers at once; the tab „Datensicherung“ polls the status (in the background, x-background) and shows the progress
 * and the result. Only one job at a time (a second start: 409 backup_job_running), and it runs in the queue of the
 * backup folder (exclusiveBackupWork), after or before the nightly run, never beside it. The file work itself runs in a
 * worker thread (server/lib/backupWorker.mjs), so encrypting gigabytes and PRAGMA integrity_check never hold up the
 * other requests. The state lives in this process: after a restart the tab sees what is left in the folder itself
 * (BackupStatusDto.otherKey, .plain).
 */

let job: BackupJobDto | null = null
let running: Promise<void> | null = null

/** The running job, or the last one since the start; a copy. */
export function currentBackupJob(): BackupJobDto | null {
  return job && { ...job, failed: [...job.failed] }
}

/** 409 backup_job_running while a job runs. */
export function refuseWhileJobRuns(): void {
  if (job?.running) throw new ServiceError(409, 'backup_job_running')
}

/** For the tests (and a clean shutdown): waits until the running job, if any, has finished. */
export async function backupJobFinished(): Promise<void> {
  await running
}

/** For the tests: forgets the last job. */
export function resetBackupJobs(): void {
  job = null
  running = null
}

export interface JobProgress {
  /** Adds files to do. */
  add: (count: number) => void
  /** One file done (failed with a reason, or not). */
  step: (failure?: BackupProblemDto | null) => void
}

export interface JobOutcome {
  result?: Partial<BackupPasswordResultDto>
  check?: BackupJobDto['check']
}

const EMPTY_RESULT: BackupPasswordResultDto = { encrypted: 0, reencrypted: 0, skipped: 0, deleted: 0, created: false }

/**
 * Starts `work` as the job (409 while another one runs). It waits for its turn in the backup folder's queue; what it
 * returns becomes the result, an error stops it (`error`). `finished` runs afterwards in any case (the access log).
 */
export function startBackupJob(
  kind: BackupJobKind, work: (progress: JobProgress) => Promise<JobOutcome>,
  finished?: (job: BackupJobDto) => void,
): BackupJobDto {
  refuseWhileJobRuns()
  const state: BackupJobDto = {
    kind, running: true, done: 0, total: 0, startedAt: new Date().toISOString(), finishedAt: null, result: null, check: null,
    error: null, failed: [],
  }
  job = state
  const progress: JobProgress = {
    add: (count) => { state.total += count },
    step: (failure) => {
      state.done++
      if (failure) state.failed.push(failure)
    },
  }
  running = exclusiveBackupWork(() => work(progress))
    .then((outcome) => {
      state.result = { ...EMPTY_RESULT, ...outcome.result }
      state.check = outcome.check ?? null
    })
    .catch((error: unknown) => {
      const failure = error as NodeJS.ErrnoException
      state.error = failure.code ?? failure.message ?? 'unknown'
      console.error(`Backup job ${kind} failed`, error)
    })
    .finally(() => {
      state.running = false
      state.finishedAt = new Date().toISOString()
      try {
        finished?.(state)
      }
      catch (error) {
        console.error('Backup job: finishing failed', error)
      }
    })
  return currentBackupJob()!
}

// ------------------------------------------------------------------------------------------------- the worker

export type WorkerStep =
  | { kind: 'encrypt'; input: string; output: string }
  | { kind: 'reencrypt'; file: string; key: number }
  | { kind: 'delete'; file: string }
  | { kind: 'check'; file: string; temp: string; key: number }

const WORKER_NAME = 'backupWorker.mjs'

/**
 * Where the worker's file may be: BACKUP_WORKER alone when set; else beside backupCrypto.mjs in the project
 * (development, tests: from the working directory or from this file) and in the container (the Dockerfile copies both to
 * /app/server/lib; the working directory is /app, the started script /app/.output/server/index.mjs).
 */
function workerCandidates(): string[] {
  if (process.env.BACKUP_WORKER) return [resolve(process.env.BACKUP_WORKER)]
  const candidates = [join(process.cwd(), 'server', 'lib', WORKER_NAME)]
  if (process.argv[1]) candidates.push(resolve(dirname(process.argv[1]), '..', '..', 'server', 'lib', WORKER_NAME))
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    candidates.push(resolve(here, '..', 'lib', WORKER_NAME), resolve(here, '..', '..', 'server', 'lib', WORKER_NAME))
  }
  catch { /* the bundle's import.meta.url may be no file URL */ }
  return [...new Set(candidates)]
}

/** The worker's file, null when it is nowhere (a broken deployment: the tab says so, the jobs fail safe). */
export function backupWorkerFile(): string | null {
  return workerCandidates().find(file => existsSync(file)) ?? null
}

/** At the server's start: logs once when the worker is missing, before anyone tries to change the password. */
export function reportMissingBackupWorker(): void {
  if (!backupWorkerFile()) {
    console.error(`Backup worker not found (looked at ${workerCandidates().join(', ')}): setting, changing and checking `
      + 'the Sicherungs-Passwort cannot work on the backup files. Copy server/lib/backupWorker.mjs (see Dockerfile) or set BACKUP_WORKER.')
  }
}

/** better-sqlite3 as this server resolves it (in the container inside .output), for the worker's integrity check. */
function sqliteModule(): string {
  const bases = [import.meta.url, process.argv[1], join(process.cwd(), 'package.json')].filter((base): base is string => !!base)
  for (const base of bases) {
    try {
      return createRequire(base).resolve('better-sqlite3')
    }
    catch { /* the next base */ }
  }
  throw new Error('better-sqlite3 not found for the backup worker')
}

/**
 * How long one step may take before the worker is stopped (a hung disk, a stuck check must not block the backup queue –
 * and with it the nightly backups – for ever): a base plus a generous time per MB of the file (at least 0.5 MB/s).
 * Changeable for the tests only.
 */
export const BACKUP_WORKER_LIMITS = { baseMs: 5 * 60_000, perMbMs: 2_000 }

function stepFile(step: WorkerStep): string {
  return step.kind === 'encrypt' ? step.input : step.file
}

function stepBudget(step: WorkerStep): number {
  let size = 0
  try {
    if (step.kind !== 'delete') size = statSync(stepFile(step)).size
  }
  catch { /* gone: the worker reports it */ }
  return BACKUP_WORKER_LIMITS.baseMs + BACKUP_WORKER_LIMITS.perMbMs * (size / (1024 * 1024))
}

/**
 * Runs the steps in a worker thread, reporting each one to `progress`. Resolves with the checks made ('check' steps)
 * and the indexes of the steps that failed; one failing step does not stop the others. A step that takes longer than
 * its budget stops the worker: it is reported as failed („timeout“) and the job ends with that error – the queue goes
 * on. A file a stopped step was writing stays as it was (atomic writes; the `.part` is swept by the nightly run), a
 * decrypted check copy is removed here.
 */
export function runInWorker(
  steps: WorkerStep[], options: { keys?: BackupKeyPair[]; recipient?: BackupRecipient | null; progress?: JobProgress } = {},
): Promise<{ checks: Array<{ file: string; readable: boolean }>; failedSteps: Set<number> }> {
  if (!steps.length) return Promise.resolve({ checks: [], failedSteps: new Set() })
  const file = backupWorkerFile()
  if (!file) return Promise.reject(Object.assign(new Error('backup worker not found'), { code: 'worker_missing' }))
  return new Promise((resolvePromise, reject) => {
    const worker = new Worker(file, {
      workerData: { steps, keys: options.keys ?? [], recipient: options.recipient ?? null, sqliteModule: sqliteModule() },
    })
    let checks: Array<{ file: string; readable: boolean }> | null = null
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const failedSteps = new Set<number>()
    const removeCheckCopies = () => Promise.all(steps.flatMap(step => (step.kind === 'check'
      ? [step.temp, `${step.temp}.part`, `${step.temp}-wal`, `${step.temp}-shm`].map(name => rm(name, { force: true }))
      : [])))
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      void removeCheckCopies().finally(() => reject(error))
    }
    const watch = (index: number) => {
      if (timer) clearTimeout(timer)
      timer = null
      const step = steps[index]
      if (!step) return
      timer = setTimeout(() => {
        failedSteps.add(index)
        options.progress?.step({ name: basename(stepFile(step)), reason: 'timeout' })
        console.error(`Backup worker: ${basename(stepFile(step))} took too long, stopped`)
        void worker.terminate()
        fail(Object.assign(new Error('backup worker timed out'), { code: 'timeout' }))
      }, stepBudget(step))
      timer.unref?.()
    }
    type Message = { type: 'progress'; index: number; failure: BackupProblemDto | null } | { type: 'done'; checks: NonNullable<typeof checks> }
    worker.on('message', (message: Message) => {
      if (settled) return
      if (message.type === 'done') checks = message.checks
      else {
        if (message.failure) failedSteps.add(message.index)
        options.progress?.step(message.failure)
        watch(message.index + 1)
      }
    })
    worker.on('error', fail)
    worker.on('exit', (code) => {
      if (settled) return
      if (!checks) return fail(new Error(`backup worker stopped (${code})`))
      settled = true
      if (timer) clearTimeout(timer)
      resolvePromise({ checks, failedSteps })
    })
    watch(0)
  })
}
