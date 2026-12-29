import { z } from 'zod'
import { CHILD_IMPORT_LIMITS } from '../../../../shared/domain/childImport'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { readChildImportFile } from '../../../services/childImport'

/**
 * „Kinder übernehmen“, step 1: reads an uploaded Excel list (.xlsx, every sheet) or CSV file (at most 5 MB) into one
 * table per sheet for the assignment of the columns, with the suggested assignment; nothing is stored, the file is
 * read in memory only. Leitung and Träger in the office (children.manage), never at the tablet.
 */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.manage', { office: true })
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'), CHILD_IMPORT_LIMITS.maxFileBytes, 'child_import_file_too_large')
  const parts = await readUploadParts(event, CHILD_IMPORT_LIMITS.maxFileBytes, 'child_import_file_too_large')
  const { file } = parseUploadParts(parts, z.object({}))
  // The .xlsx is read in a worker thread with a time limit (server/lib/xlsx.ts).
  return await readChildImportFile(useDb(), actor, actor.facilityId, file)
})
