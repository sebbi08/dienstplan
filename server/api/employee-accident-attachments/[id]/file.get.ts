import { documentResponseHeaders } from '../../../lib/documentHttp'
import { fileQuery, idParams } from '../../../schemas'
import { readEmployeeAccidentAttachment } from '../../../services/accidents'
import { attachmentSubject, logAccess } from '../../../services/accessLog'

/** An attachment of an employee's accident report, for whoever reads the report (never the tablet). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event)
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const query = await getValidatedQuery(event, fileQuery.parse)
  const db = useDb()
  const file = readEmployeeAccidentAttachment(db, accidentActor(event, user), id)
  const download = query.download === '1'
  logAccess(db, user, {
    action: 'employee.document', subject: attachmentSubject(db, id), objectId: id, always: download,
    detail: download ? 'Unfallanzeige: Anhang, heruntergeladen' : 'Unfallanzeige: Anhang',
  })
  setResponseHeaders(event, documentResponseHeaders(file, query.download === '1'))
  return file.data
})
