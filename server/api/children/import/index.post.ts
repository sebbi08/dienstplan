import { CHILD_IMPORT_LIMITS } from '../../../../shared/domain/childImport'
import { assertUploadLength } from '../../../lib/documentHttp'
import { childImportSchema } from '../../../schemas'
import { logAccess, NO_SUBJECT } from '../../../services/accessLog'
import { commitChildImport } from '../../../services/childImport'

/**
 * „Kinder übernehmen“, step 4 („Übernehmen“): the chosen rows checked again and created in one transaction (all or
 * none). One entry in the Zugriffsprotokoll per import, with the number of children – no names. Leitung and Träger in
 * the office (children.manage), never at the tablet.
 */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.manage', { office: true })
  assertUploadLength(getRequestHeader(event, 'content-length'), CHILD_IMPORT_LIMITS.maxBodyBytes, 'child_import_too_big')
  const body = await readValidatedBody(event, childImportSchema.parse)
  const db = useDb()
  const result = commitChildImport(db, actor, actor.facilityId, body)
  logAccess(db, actor, {
    action: 'child.import', subject: { ...NO_SUBJECT, facilityId: actor.facilityId },
    detail: result.created === 1 ? '1 Kind angelegt' : `${result.created} Kinder angelegt`,
  })
  return result
})
