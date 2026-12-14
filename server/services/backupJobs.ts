import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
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

/**
 * Where the worker's file is: beside backupCrypto.mjs in the project (development, tests) and in the container (the
 * Dockerfile copies both to /app/server/lib, the working directory being /app). The server's bundle has no file of its
 * own to point to, so the working directory decides; BACKUP_WORKER overrides it.
 */
function workerFile(): string {
  const file = process.env.BACKUP_WORKER || join(process.cwd(), 'server', 'lib', 'backupWorker.mjs')
  if (!existsSync(file)) throw new Error(`backup worker not found: ${file}`)
  return file
}

/** better-sqlite3 as this server resolves it (in the container inside .output), for the worker's integrity check. */
function sqliteModule(): string {
  return createRequire(import.meta.url).resolve('better-sqlite3')
}

/**
 * Runs the steps in a worker thread, reporting each one to `progress`. Resolves with the checks made ('check' steps)
 * and the indexes of the steps that failed; one failing step does not stop the others.
 */
export function runInWorker(
  steps: WorkerStep[], options: { keys?: BackupKeyPair[]; recipient?: BackupRecipient | null; progress?: JobProgress } = {},
): Promise<{ checks: Array<{ file: string; readable: boolean }>; failedSteps: Set<number> }> {
  if (!steps.length) return Promise.resolve({ checks: [], failedSteps: new Set() })
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile(), {
      workerData: { steps, keys: options.keys ?? [], recipient: options.recipient ?? null, sqliteModule: sqliteModule() },
    })
    let checks: Array<{ file: string; readable: boolean }> | null = null
    const failedSteps = new Set<number>()
    type Message = { type: 'progress'; index: number; failure: BackupProblemDto | null } | { type: 'done'; checks: NonNullable<typeof checks> }
    worker.on('message', (message: Message) => {
      if (message.type === 'done') checks = message.checks
      else {
        if (message.failure) failedSteps.add(message.index)
        options.progress?.step(message.failure)
      }
    })
    worker.on('error', reject)
    worker.on('exit', code => (checks ? resolve({ checks, failedSteps }) : reject(new Error(`backup worker stopped (${code})`))))
  })
}
