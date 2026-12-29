import { handbookPageAccess } from '../../shared/domain/handbookAccess'
import { pdfQuery } from '../schemas'

export default defineServiceHandler(async (event) => {
  // Any signed-in person (not the tablet); the print page itself then checks what this person may see.
  const user = await requireUser(event)
  const { path, name } = await getValidatedQuery(event, pdfQuery.parse)
  if (!PDF_PATH.test(path)) throw createError({ statusCode: 400, statusMessage: 'invalid_pdf_path', data: { code: 'invalid_pdf_path' } })
  // The handbook's printouts hang on the role, not on data the page loads: refused here already, in any spelling the
  // router accepts (the page guards would render the start page instead).
  if (handbookPageAccess(path, user) === false) {
    throw createError({ statusCode: 403, statusMessage: 'forbidden', data: { code: 'forbidden' } })
  }
  const pdf = await renderPdf(path, getRequestHeader(event, 'cookie')).catch((error) => {
    // Too slow: the PDF itself (PDF_TIMEOUT) or loading its page (Playwright's TimeoutError).
    if (error instanceof Error && (error.message === PDF_TIMEOUT || error.name === 'TimeoutError')) {
      throw createError({ statusCode: 504, statusMessage: 'pdf_timeout', data: { code: 'pdf_timeout' } })
    }
    throw error
  })
  setResponseHeaders(event, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${name.endsWith('.pdf') ? name : `${name}.pdf`}"`,
    'Cache-Control': 'no-store',
  })
  return pdf
})
