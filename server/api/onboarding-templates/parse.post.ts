import { z } from 'zod'
import { CHILD_IMPORT_LIMITS } from '../../../shared/domain/childImport'
import { assertUploadLength, parseUploadParts, readUploadParts } from '../../lib/documentHttp'
import { readOnboardingFile } from '../../services/onboardingTemplates'

/**
 * „Aus Datei einlesen“: the steps of an Excel (.xlsx) or CSV file (at most 5 MB) as rows for the preview; nothing is
 * stored, the file is read in memory only.
 */
export default defineServiceHandler(async (event) => {
  await requirePermission(event, 'settings.facility')
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'), CHILD_IMPORT_LIMITS.maxFileBytes, 'child_import_file_too_large')
  const { file } = parseUploadParts(await readUploadParts(event, CHILD_IMPORT_LIMITS.maxFileBytes, 'child_import_file_too_large'), z.object({}))
  return await readOnboardingFile(file)
})
