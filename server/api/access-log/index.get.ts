import type { AccessLogPageDto } from '../../../shared/types/api'
import { accessLogQuery } from '../../schemas'
import { exportAccessLog, filterDetail, listAccessLog, logAccess } from '../../services/accessLog'

/**
 * Mehr → Zugriffsprotokoll: a page of the filtered log, newest first, across every facility – the Träger only
 * (accessLog.view, fixed at the Träger). `print=1` (the printout) answers the whole filtered view and is itself logged
 * as an output. There is no route that changes or deletes an entry.
 */
export default defineServiceHandler(async (event): Promise<AccessLogPageDto> => {
  const user = await requirePermission(event, 'accessLog.view', { facility: 'none' })
  const { page, print, ...filter } = await getValidatedQuery(event, accessLogQuery.parse)
  const db = useDb()
  if (print !== '1') return listAccessLog(db, filter, page ?? 1)
  const view = exportAccessLog(db, filter)
  logAccess(db, user, { action: 'list.accessLog', detail: `Ausdruck, ${filterDetail(db, filter, view)}` })
  return view
})
