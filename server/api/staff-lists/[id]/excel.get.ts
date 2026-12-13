import { todayIso } from '../../../../shared/domain/dates'
import { csvResponseHeaders } from '../../../lib/documentHttp'
import { idParams } from '../../../schemas'
import { staffListExcel } from '../../../services/staffLists'
import { logAccess } from '../../../services/accessLog'

/** „Excel-Datei“ of a list: the table as the viewer sees it today (semicolon CSV like the cash book's). */
export default defineServiceHandler(async (event) => {
  const viewer = await requirePermission(event, 'employees.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const file = staffListExcel(db, viewer.facilityId, viewer, id, todayIso())
  logAccess(db, viewer, { action: 'list.export', subject: undefined, detail: `Mitarbeiter-Liste: ${file.filename}`, objectId: id })
  setResponseHeaders(event, csvResponseHeaders(file.filename))
  return file.body
})
