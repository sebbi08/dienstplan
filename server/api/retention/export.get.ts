import { Readable } from 'node:stream'
import { PAGE_FETCH_HEADER, attachmentDisposition, refuseCrossSite, refuseWithoutPageHeader } from '../../lib/documentHttp'
import { dataExportQuery } from '../../schemas'
import { createDataExport } from '../../services/dataExport'

/**
 * „Datenauskunft“ (Art. 15/20 DSGVO): the ZIP of one person's data (Übersicht.pdf, Daten, Dokumente), made on request
 * and streamed – never stored, never cached. Only the Träger (retention.delete, fixed at the Träger, every facility);
 * written into the Zugriffsprotokoll as „Datenexport erstellt“. A request another site made is refused before anything
 * is read or logged (refuseCrossSite), and so is one without the header only the app's own page sends
 * (refuseWithoutPageHeader): the page fetches the file itself.
 */
export default defineServiceHandler(async (event) => {
  const provider = await requirePermission(event, 'retention.delete', { facility: 'none' })
  refuseCrossSite(getHeader(event, 'sec-fetch-site'))
  refuseWithoutPageHeader(getHeader(event, PAGE_FETCH_HEADER))
  const subject = await getValidatedQuery(event, dataExportQuery.parse)
  const file = await createDataExport(useDb(), provider, subject, renderHtmlPdf)
  setResponseHeaders(event, {
    'Content-Type': 'application/zip',
    'Content-Disposition': attachmentDisposition(file.filename),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  })
  return Readable.from(file.chunks)
})
