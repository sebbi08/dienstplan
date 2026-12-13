import { csvResponseHeaders } from '../../lib/documentHttp'
import { accessLogQuery } from '../../schemas'
import { accessLogCsv, filterDetail, logAccess } from '../../services/accessLog'

/** Mehr → Zugriffsprotokoll → „Excel-Datei“: every entry of the filtered view as a semicolon CSV (Träger only); logged as an output. */
export default defineServiceHandler(async (event) => {
  const user = await requirePermission(event, 'accessLog.view', { facility: 'none' })
  const { page: _page, print: _print, ...filter } = await getValidatedQuery(event, accessLogQuery.parse)
  const db = useDb()
  const file = accessLogCsv(db, filter)
  logAccess(db, user, { action: 'list.accessLog', detail: `Excel-Datei, ${filterDetail(db, filter, file)}` })
  setResponseHeaders(event, csvResponseHeaders(file.filename))
  return file.body
})
