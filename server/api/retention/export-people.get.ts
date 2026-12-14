import { todayIso } from '../../../shared/domain/dates'
import type { DataExportPeople } from '../../../shared/domain/dataExport'
import { dataExportPeople } from '../../services/dataExport'

/**
 * „Datenauskunft“: everyone whose data the Träger can export – every child record, employee and account of every
 * facility, every applicant never hired, every Infogespräch without a child record. No guard against other sites
 * here: the list has no side effect, and the server-side render forwards the request's Sec-Fetch-Site (a link from
 * another site would otherwise break the page).
 */
export default defineServiceHandler(async (event): Promise<DataExportPeople> => {
  await requirePermission(event, 'retention.delete', { facility: 'none' })
  setResponseHeaders(event, { 'Cache-Control': 'no-store' })
  return dataExportPeople(useDb(), todayIso())
})
