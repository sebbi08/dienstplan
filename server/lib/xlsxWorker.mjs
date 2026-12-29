// „Kinder übernehmen“: reads an uploaded Excel file in a worker thread (server/lib/xlsx.ts starts it with a time and a
// heap limit), so a file that is slow or big to read never holds up the server – tablets stamping, the plan, the
// sign-in. Also the Word files of the Einarbeitungs-Checklisten. Plain JavaScript beside xlsxReader.mjs and
// docxReader.mjs; the Dockerfile copies all three into the runtime image.
//
// workerData: { data: Uint8Array (the file), limits: XlsxLimits, format: 'xlsx' | 'docx' (a Word file, docxReader.mjs) }
// Message to the parent: { result } (see readXlsxWorkbook, readDocxBlocks) or { error: { status, code, details, unexpected? } } –
// `unexpected` (name and message of an error that is no refusal of the reader, e.g. a bug; never file content) is
// logged by the server.
import { parentPort, workerData } from 'node:worker_threads'
import { readDocxBlocks } from './docxReader.mjs'
import { readXlsxWorkbook, XlsxError } from './xlsxReader.mjs'

const { data, limits, format } = workerData
try {
  const read = format === 'docx' ? readDocxBlocks : readXlsxWorkbook
  parentPort.postMessage({ result: read(Buffer.from(data.buffer, data.byteOffset, data.byteLength), limits) })
}
catch (error) {
  parentPort.postMessage({
    error: error instanceof XlsxError
      ? { status: error.status, code: error.code, details: error.details }
      : { status: 400, code: 'child_import_file_broken', unexpected: `${error?.name ?? 'Error'}: ${String(error?.message ?? error).slice(0, 200)}` },
  })
}
