import { todayIso } from '../../../shared/domain/dates'
import type { DataExportPeople } from '../../../shared/domain/dataExport'
import { refuseCrossSite } from '../../lib/documentHttp'
import { dataExportPeople } from '../../services/dataExport'

/**
 * „Datenauskunft“: everyone whose data the Träger can export – every child record, employee and account of every
 * facility, every applicant never hired, every Infogespräch without a child record.
 */
export default defineServiceHandler(async (event): Promise<DataExportPeople> => {
  await requirePermission(event, 'retention.delete', { facility: 'none' })
  refuseCrossSite(getHeader(event, 'sec-fetch-site'))
  setResponseHeaders(event, { 'Cache-Control': 'no-store' })
  return dataExportPeople(useDb(), todayIso())
})
