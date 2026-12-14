import { Readable } from 'node:stream'
import { dataExportQuery } from '../../schemas'
import { createDataExport } from '../../services/dataExport'

/**
 * „Datenauskunft“ (Art. 15/20 DSGVO): the ZIP of one person's data (Übersicht.pdf, Daten, Dokumente), made on request
 * and streamed – never stored, never cached. Only the Träger (retention.delete, fixed at the Träger, every facility);
 * written into the Zugriffsprotokoll as „Datenexport erstellt“.
 */
export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'retention.delete', { facility: 'none' })
  const subject = await getValidatedQuery(event, dataExportQuery.parse)
  const file = await createDataExport(useDb(), provider, subject, renderHtmlPdf)
  const ascii = file.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
  setResponseHeaders(event, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  })
  return Readable.from(file.chunks)
})
