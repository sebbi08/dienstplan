import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import type { WordBlock } from '../../shared/domain/onboarding'
import type { XlsxLimits, XlsxSheet } from './xlsxReader.mjs'
import { ServiceError } from './errors'

export type { XlsxLimits, XlsxRow, XlsxSheet } from './xlsxReader.mjs'
export { isDateFormatCode, isZip, zipEntryNames } from './xlsxReader.mjs'

/**
 * „Kinder übernehmen“: the worksheets of an uploaded Excel file, read by server/lib/xlsxReader.mjs (ZIP and XML
 * read defensively in one forward pass, see there) in a **worker thread** (server/lib/xlsxWorker.mjs), so a file that is
 * slow or big to read never holds up the server:
 * - the worker is stopped after `timeoutMs` (422 child_import_file_slow) and its JS heap is capped (`heapMb`; over it the
 *   worker dies: 413 child_import_too_big);
 * - one file at a time: a second upload meanwhile gets 429 child_import_busy, until the previous worker has ended;
 * - the worker's file missing (a broken deployment: the Dockerfile copies the .mjs files to /app/server/lib) → 503
 *   child_import_unavailable, logged once.
 * The worker gets a copy of the file (moved, not cloned) and nothing else of the server.
 */
export interface XlsxRunLimits {
  timeoutMs: number
  heapMb: number
}

/** A real list (2000 children) reads in well under a second; the time limit is for files made to be slow. */
export const XLSX_RUN_LIMITS: XlsxRunLimits = { timeoutMs: 10_000, heapMb: 192 }

const WORKER_NAME = 'xlsxWorker.mjs'

/**
 * Where the worker's file may be: beside this file in the project (development, tests: from the working directory or
 * from this file) and in the container (the Dockerfile copies it to /app/server/lib; the working directory is /app, the
 * started script /app/.output/server/index.mjs).
 */
function workerCandidates(): string[] {
  const candidates = [join(process.cwd(), 'server', 'lib', WORKER_NAME)]
  if (process.argv[1]) candidates.push(resolve(dirname(process.argv[1]), '..', '..', 'server', 'lib', WORKER_NAME))
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    candidates.push(resolve(here, WORKER_NAME), resolve(here, '..', '..', 'server', 'lib', WORKER_NAME))
  }
  catch { /* the bundle's import.meta.url may be no file URL */ }
  return [...new Set(candidates)]
}

let reportedMissing = false
function workerFile(): string {
  const file = workerCandidates().find(candidate => existsSync(candidate))
  if (file) return file
  if (!reportedMissing) {
    reportedMissing = true
    console.error(`Excel reader not found (looked at ${workerCandidates().join(', ')}): „Kinder übernehmen“ cannot read .xlsx files. `
      + 'Copy server/lib/xlsxWorker.mjs, xlsxReader.mjs and docxReader.mjs (see Dockerfile).')
  }
  throw new ServiceError(503, 'child_import_unavailable')
}

let running = false
let reportedFailure = false
/** An unexpected failure of the reader (a bug, a missing module, a crash): logged once, without the file's content. */
function reportFailure(what: string): void {
  if (reportedFailure) return
  reportedFailure = true
  console.error(`Excel reader failed unexpectedly („Kinder übernehmen“): ${what}`)
}

/**
 * The worksheets with their rows (see readXlsxWorkbook in xlsxReader.mjs), read in a worker thread within `run`.
 * Refusals of the reader come as ServiceErrors with its codes (child_import_file_broken, child_import_file_protected,
 * child_import_too_big, child_import_too_many_sheets); a limit of one sheet is that sheet's `problem`.
 */
export const readXlsxSheets = (data: Buffer, limits: XlsxLimits, run: XlsxRunLimits = XLSX_RUN_LIMITS): Promise<XlsxSheet[]> =>
  readInWorker<XlsxSheet[]>('xlsx', data, limits, run)

/** The paragraphs and tables of a Word file (see readDocxBlocks in docxReader.mjs), read the same way with the same refusals. */
export const readWordBlocks = (data: Buffer, limits: XlsxLimits, run: XlsxRunLimits = XLSX_RUN_LIMITS): Promise<WordBlock[]> =>
  readInWorker<WordBlock[]>('docx', data, limits, run)

async function readInWorker<T>(format: 'xlsx' | 'docx', data: Buffer, limits: XlsxLimits, run: XlsxRunLimits): Promise<T> {
  if (running) throw new ServiceError(429, 'child_import_busy')
  const file = workerFile()
  running = true
  try {
    return await new Promise<T>((resolvePromise, reject) => {
      // A copy of its own, moved (not cloned) into the worker.
      const copy = new Uint8Array(data)
      const worker = new Worker(file, {
        workerData: { data: copy, limits, format },
        transferList: [copy.buffer],
        resourceLimits: { maxOldGenerationSizeMb: run.heapMb, maxYoungGenerationSizeMb: 32 },
        stdout: true,
        stderr: true,
      })
      worker.stdout.resume()
      worker.stderr.resume()
      let settled = false
      const finish = (error: ServiceError | null, result?: T) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (error) reject(error)
        else resolvePromise(result!)
      }
      // Over time: stopped; the answer comes once the worker has really ended ('exit'), so the next file waits for it.
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        void worker.terminate()
      }, run.timeoutMs)
      worker.once('message', (message: { result?: T; error?: { status: number; code: string; details?: Record<string, unknown>; unexpected?: string } }) => {
        if (timedOut) return
        if (message.error?.unexpected) reportFailure(message.error.unexpected)
        if (message.result) finish(null, message.result)
        else finish(new ServiceError(message.error?.status ?? 400, message.error?.code ?? 'child_import_file_broken', message.error?.details))
      })
      // Over the heap limit (ERR_WORKER_OUT_OF_MEMORY) or any other crash.
      worker.once('error', (error: Error & { code?: string }) => {
        if (timedOut) return
        if (error.code !== 'ERR_WORKER_OUT_OF_MEMORY') reportFailure(`${error.code ?? error.name}: ${String(error.message).slice(0, 200)}`)
        finish(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new ServiceError(413, 'child_import_too_big') : new ServiceError(400, 'child_import_file_broken'))
      })
      worker.once('exit', () => finish(new ServiceError(timedOut ? 422 : 400, timedOut ? 'child_import_file_slow' : 'child_import_file_broken')))
    })
  }
  finally {
    running = false
  }
}
