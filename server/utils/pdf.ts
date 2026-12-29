import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from 'playwright-core'

/**
 * Print views that may be turned into a PDF: every page under /print (the plan, the child printouts under
 * /print/children incl. the observation forms /print/children/forms/<id>, the employee's own forms under
 * /print/my-forms, the team meetings /print/team-meetings/<id>) and under /admin/print (calendar, cash book, early closures, sick days, time, staff talk forms, emergency contacts).
 * „Kinderakte drucken“ (/print/children/record/<id>) may name its sections ("sections=master,contacts,…" in the sheet's
 * order, see shared/domain/childPrint.ts); without them it prints all. Several „Betreuungskosten-Bescheinigungen“
 * (/print/children/care-fees/batch) name their letters ("ids=12,15,…", at most CARE_FEE_BATCH_MAX).
 * Who may see a page is still checked when it renders with the requester's cookies. The plan may name one group, the
 * year calendar also "none" (the people without a group); the list of accidents its filter (children or employees), the
 * § 34 IfSG list "open". The plan and the year calendar may add „Interne Termine mitdrucken“ ("internal=1", alone or
 * after the group; the server honours it only for whoever sees all appointments). Only the plan (/print/<year>/<month>)
 * may add „Stunden mitdrucken“ ("hours=1", after the group and „internal=1“; the server honours it only for a plan
 * editor) and „Dienste als Kürzel“ ("short=1", last; it needs no server check: it only changes how the print page
 * shows the same data, the plan route does not even receive it).
 */
export const PDF_PATH =
  /^\/(?:admin\/)?print\/[\w\-/]+(?:\?(?:group=(?:\d+|none)(?:&internal=1)?|internal=1|filter=(?:child|employee|open)))?$|^\/print\/\d{4}\/\d{1,2}\?(?:group=\d+&)?(?:internal=1&)?(?:hours=1|(?:hours=1&)?short=1)$|^\/print\/children\/record\/\d+\?sections=(?:master|contacts|health|consents|notes|school)(?:,(?:master|contacts|health|consents|notes|school)){0,5}$|^\/print\/children\/care-fees\/batch\?ids=\d{1,9}(?:,\d{1,9}){0,299}$/

/** The message of the error of a letter that does not fit on its page (renderPdf with `onePage`). */
export const PDF_TOO_LONG = 'pdf_too_long'

/** The app as the headless browser reaches it from inside the server (no detour over the public domain). */
function internalOrigin(): string {
  return process.env.PDF_ORIGIN || `http://127.0.0.1:${process.env.PORT || 3000}`
}

let browser: Promise<Browser> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
/** Renders in progress: the browser is only closed when none is running (a long Übersicht must not lose it midway). */
let active = 0
/** The browser is started on first use and closed again after a quiet minute, so it costs memory only briefly. */
const IDLE_MS = 60_000
/**
 * The longest a PDF may take. The Datenauskunft's ZIP then holds the Übersicht as HTML instead; a letter's PDF must end
 * because the letters are made one after the other (server/lib/careFeeLetterPrint.ts): a hanging one would stop all.
 */
const PDF_TIMEOUT_MS = 120_000

function useBrowser(): Promise<Browser> {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  active++
  // Docker gives /dev/shm only 64 MB; Chromium then uses /tmp instead.
  browser ??= chromium.launch({ args: ['--disable-dev-shm-usage'] }).catch((error) => {
    browser = null
    throw error
  })
  return browser
}

function releaseLater(): void {
  active = Math.max(0, active - 1)
  if (active > 0) return
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (active > 0) return
    const closing = browser
    browser = null
    closing?.then(open => open.close()).catch(() => undefined)
  }, IDLE_MS)
}

/** `work`, or a rejection after `ms` (Playwright's page.pdf has no timeout of its own). */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('pdf_timeout')), ms) })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

/** Runs `work` in a fresh browser context; the context is closed and the browser released (counted) whatever happens. */
async function inContext<T>(options: BrowserContextOptions, work: (context: BrowserContext) => Promise<T>): Promise<T> {
  const opened = useBrowser()
  try {
    const context = await (await opened).newContext(options)
    try {
      return await work(context)
    }
    finally {
      await context.close().catch(() => undefined)
    }
  }
  finally {
    releaseLater()
  }
}

/**
 * Renders a self-contained HTML document as an A4 PDF with page numbers – the „Übersicht“ of the Datenauskunft
 * (server/services/dataExport.ts), built on the server from data the Träger may see. The page gets no cookies and no
 * origin, JavaScript is off and every request it would make is refused, so nothing in the data can load or run anything.
 * Fails after PDF_TIMEOUT_MS (the caller then keeps the HTML).
 */
export function renderHtmlPdf(html: string): Promise<Buffer> {
  return inContext({ javaScriptEnabled: false }, async (context) => {
    await context.route('**/*', route => route.abort())
    const page = await context.newPage()
    await page.setContent(html, { waitUntil: 'load', timeout: PDF_TIMEOUT_MS })
    await page.emulateMedia({ media: 'print' })
    return await withTimeout(page.pdf({
      format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#555">Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>', tagged: true,
    }), PDF_TIMEOUT_MS)
  })
}

/**
 * Renders one of the app's print pages as a PDF, signed in as the requesting user (their cookies are passed on),
 * so the page shows exactly what that user may see and print. `onePage` (a letter on one sheet): waits until the page has
 * measured its letter sheet (data-letter-fit, app/components/letter/LetterSheet.vue) and refuses one whose text does not
 * fit (PDF_TOO_LONG) – the sheet itself never grows over its page.
 */
export function renderPdf(path: string, cookieHeader: string | undefined, options: { onePage?: boolean } = {}): Promise<Buffer> {
  const origin = internalOrigin()
  return inContext({}, async (context) => {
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
    if (options.onePage) {
      const sheet = page.locator('[data-letter-fit="yes"], [data-letter-fit="no"]').first()
      await sheet.waitFor({ state: 'attached', timeout: 10_000 })
      if (await sheet.getAttribute('data-letter-fit') === 'no') throw new Error(PDF_TOO_LONG)
    }
    return await withTimeout(page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }), PDF_TIMEOUT_MS)
  })
}
