import { todayIso } from '../../../shared/domain/dates'
import type { DataExportPerson } from '../../../shared/domain/dataExport'
import { dataExportPeople } from '../../services/dataExport'

/** „Datenauskunft“: everyone whose data the Träger can export – every child record, employee and account of every facility. */
export default defineServiceHandler(async (event): Promise<{ children: DataExportPerson[]; employees: DataExportPerson[] }> => {
  await requirePermission(event, 'retention.delete', { facility: 'none' })
  setResponseHeaders(event, { 'Cache-Control': 'no-store' })
  return dataExportPeople(useDb(), todayIso())
})
