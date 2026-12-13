import { todayIso } from '../../../../../shared/domain/dates'
import { csvResponseHeaders } from '../../../../lib/documentHttp'
import { cashCsvQuery, idParams } from '../../../../schemas'
import { boxCsv } from '../../../../services/cashClosing'
import { logAccess } from '../../../../services/accessLog'

/** The CSV file (for Excel) of a month or, without `month`, of the calendar year of a box of the active facility. */
export default defineServiceHandler(async (event) => {
  const admin = await requirePermission(event, 'cash.view')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const { year, month } = await getValidatedQuery(event, cashCsvQuery.parse)
  const db = useDb()
  const file = boxCsv(db, admin.facilityId, id, year, month ?? null, todayIso())
  logAccess(db, admin, { action: 'list.export', subject: undefined, detail: `Kasse: ${file.filename}`, objectId: id })
  setResponseHeaders(event, csvResponseHeaders(file.filename))
  return file.body
})
