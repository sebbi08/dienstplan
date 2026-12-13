import { assertUploadLength, parseUploadParts, readUploadParts } from '../../../lib/documentHttp'
import { attachmentFields, formIdParams } from '../../../schemas'
import { addEmployeeAccidentAttachment } from '../../../services/accidents'
import { formSubject, logAccess } from '../../../services/accessLog'

/** Attaches a photo or PDF to an employee's accident report; the service checks the edit right and the file. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { formId } = await getValidatedRouterParams(event, formIdParams.parse)
  // Reject before the body is read into memory.
  assertUploadLength(getRequestHeader(event, 'content-length'))
  const { file } = parseUploadParts(await readUploadParts(event), attachmentFields)
  const db = useDb()
  const created = addEmployeeAccidentAttachment(db, accidentActor(event, user), formId, file)
  logAccess(db, user, { action: 'employee.change', subject: formSubject(db, formId), detail: 'Unfallanzeige: Anhang', objectId: created })
  return { id: created }
})
