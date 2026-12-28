import { CHILD_IMPORT_LIMITS } from '../../../../shared/domain/childImport'
import { checkpointWal } from '../../../db/client'
import { assertUploadLength } from '../../../lib/documentHttp'
import { childImportPreviewSchema } from '../../../schemas'
import { previewChildImport } from '../../../services/childImport'

/**
 * „Kinder übernehmen“, step 3: checks the children of the Hauptblatt with the rows of the other sheets and tries them
 * in a transaction that is rolled back – nothing is kept; the write-ahead log is folded afterwards (also after an
 * error), so no page of the trial stays in it. Leitung and Träger in the office (children.manage), never at the tablet.
 */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.manage', { office: true })
  assertUploadLength(getRequestHeader(event, 'content-length'), CHILD_IMPORT_LIMITS.maxBodyBytes, 'child_import_too_big')
  const body = await readValidatedBody(event, childImportPreviewSchema.parse)
  try {
    return previewChildImport(useDb(), actor, actor.facilityId, body)
  }
  finally {
    checkpointWal(useSqlite())
  }
})
