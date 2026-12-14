import { chromium, type Browser } from 'playwright-core'

/**
 * Print views that may be turned into a PDF: every page under /print (the plan, the child printouts under
 * /print/children incl. the observation forms /print/children/forms/<id>, the employee's own forms under
 * /print/my-forms, the team meetings /print/team-meetings/<id>) and under /admin/print (calendar, cash book, early closures, sick days, time, staff talk forms, emergency contacts).
 * „Kinderakte drucken“ (/print/children/record/<id>) may name its sections ("sections=master,contacts,…" in the sheet's
 * order, see shared/domain/childPrint.ts); without them it prints all.
 * Who may see a page is still checked when it renders with the requester's cookies. The plan may name one group, the
 * year calendar also "none" (the people without a group); the list of accidents its filter (children or employees), the
 * § 34 IfSG list "open". The plan and the year calendar may add „Interne Termine mitdrucken“ ("internal=1", alone or
 * after the group; the server honours it only for whoever sees all appointments). Only the plan (/print/<year>/<month>)
 * may add „Stunden mitdrucken“ ("hours=1", after the group and „internal=1“; the server honours it only for a plan
 * editor) and „Dienste als Kürzel“ ("short=1", last; it needs no server check: it only changes how the print page
 * shows the same data, the plan route does not even receive it).
 */
export const PDF_PATH =
  /^\/(?:admin\/)?print\/[\w\-/]+(?:\?(?:group=(?:\d+|none)(?:&internal=1)?|internal=1|filter=(?:child|employee|open)))?$|^\/print\/\d{4}\/\d{1,2}\?(?:group=\d+&)?(?:internal=1&)?(?:hours=1|(?:hours=1&)?short=1)$|^\/print\/children\/record\/\d+\?sections=(?:master|contacts|health|consents|notes|school)(?:,(?:master|contacts|health|consents|notes|school)){0,5}$/

/** The app as the headless browser reaches it from inside the server (no detour over the public domain). */
function internalOrigin(): string {
  return process.env.PDF_ORIGIN || `http://127.0.0.1:${process.env.PORT || 3000}`
}

let browser: Promise<Browser> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
/** The browser is started on first use and closed again after a quiet minute, so it costs memory only briefly. */
const IDLE_MS = 60_000

function useBrowser(): Promise<Browser> {
  if (idleTimer) clearTimeout(idleTimer)
  // Docker gives /dev/shm only 64 MB; Chromium then uses /tmp instead.
  browser ??= chromium.launch({ args: ['--disable-dev-shm-usage'] }).catch((error) => {
    browser = null
    throw error
  })
  return browser
}

function releaseLater(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    const closing = browser
    browser = null
    closing?.then(open => open.close()).catch(() => undefined)
  }, IDLE_MS)
}

/**
 * Renders a self-contained HTML document as an A4 PDF with page numbers – the „Übersicht“ of the Datenauskunft
 * (server/services/dataExport.ts), built on the server from data the Träger may see. The page gets no cookies and no
 * origin, JavaScript is off and every request it would make is refused, so nothing in the data can load or run anything.
 */
export async function renderHtmlPdf(html: string): Promise<Buffer> {
  const context = await (await useBrowser()).newContext({ javaScriptEnabled: false })
  try {
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    await page.setContent(html, { waitUntil: 'load', timeout: 120_000 })
    await page.emulateMedia({ media: 'print' })
    return await page.pdf({
      format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#555">Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>', tagged: true,
    })
  }
  finally {
    await context.close().catch(() => undefined)
    releaseLater()
  }
}

/**
 * Renders one of the app's print pages as a PDF, signed in as the requesting user (their cookies are passed on),
 * so the page shows exactly what that user may see and print.
 */
export async function renderPdf(path: string, cookieHeader: string | undefined): Promise<Buffer> {
  const origin = internalOrigin()
  const context = await (await useBrowser()).newContext()
  try {
    const cookies = (cookieHeader ?? '').split(';').map(part => part.trim()).filter(Boolean).map((part) => {
      const index = part.indexOf('=')
      return { name: part.slice(0, index), value: part.slice(index + 1), url: origin }
    }).filter(cookie => cookie.name)
    if (cookies.length) await context.addCookies(cookies)
    const page = await context.newPage()
    const response = await page.goto(`${origin}${path}`, { waitUntil: 'networkidle', timeout: 30_000 })
    if (!response || !response.ok()) throw createError({ statusCode: 502, statusMessage: 'pdf_page_failed', data: { code: 'pdf_page_failed' } })
    // Someone who may not see the page is redirected (e.g. to the login or the own plan): no PDF of another page.
    const reached = new URL(page.url())
    if (reached.pathname + reached.search !== path) throw createError({ statusCode: 403, statusMessage: 'forbidden', data: { code: 'forbidden' } })
    await page.emulateMedia({ media: 'print' })
    return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
  }
  finally {
    await context.close().catch(() => undefined)
    releaseLater()
  }
}
