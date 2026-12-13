import { todayIso } from '../../../../shared/domain/dates'
import { assertUploadLength, parseUploadForm, readUploadParts } from '../../../lib/documentHttp'
import { idParams } from '../../../schemas'
import { uploadDocument } from '../../../services/childDocuments'
import { childSubject, logAccess } from '../../../services/accessLog'

export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.edit')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file, meta } = parseUploadForm(await readUploadParts(event))
  const db = useDb()
  const created = uploadDocument(db, actor, actor.facilityId, id, meta, file, todayIso())
  logAccess(db, actor, { action: 'child.change', subject: childSubject(db, id), detail: 'Dokument hochgeladen', objectId: created })
  return { id: created }
})
