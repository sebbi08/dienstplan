// „Kinder übernehmen“: reads an uploaded Excel file in a worker thread (server/lib/xlsx.ts starts it with a time and a
// heap limit), so a file that is slow or big to read never holds up the server – tablets stamping, the plan, the
// sign-in. Plain JavaScript beside xlsxReader.mjs; the Dockerfile copies both into the runtime image.
//
// workerData: { data: Uint8Array (the file), limits: XlsxLimits }
// Message to the parent: { sheets } (see readXlsxWorkbook) or { error: { status, code, details, unexpected? } } –
// `unexpected` (name and message of an error that is no refusal of the reader, e.g. a bug; never file content) is
// logged by the server.
import { parentPort, workerData } from 'node:worker_threads'
import { readXlsxWorkbook, XlsxError } from './xlsxReader.mjs'

const { data, limits } = workerData
try {
  const sheets = readXlsxWorkbook(Buffer.from(data.buffer, data.byteOffset, data.byteLength), limits)
  parentPort.postMessage({ sheets })
}
catch (error) {
  parentPort.postMessage({
    error: error instanceof XlsxError
      ? { status: error.status, code: error.code, details: error.details }
      : { status: 400, code: 'child_import_file_broken', unexpected: `${error?.name ?? 'Error'}: ${String(error?.message ?? error).slice(0, 200)}` },
  })
}
