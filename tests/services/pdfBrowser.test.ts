import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The browser behind the PDFs (server/utils/pdf.ts) with a stand-in for Playwright: a crashed Chromium (killed for its
 * memory) must cost at most the PDF it was making.
 */
const DIED = 'page.goto: Target page, context or browser has been closed'
class FakeBrowser {
  alive = true
  private gone: (() => void)[] = []
  constructor(private page: (browser: FakeBrowser) => Promise<Buffer>) {}
  on(_event: 'disconnected', run: () => void) { this.gone.push(run) }
  isConnected() { return this.alive }
  crash(notice = true) {
    if (notice) this.alive = false
    if (notice) for (const run of this.gone) run()
    else this.page = async () => { throw new Error(DIED) }
  }
  async newContext() {
    if (!this.alive) throw new Error(DIED)
    let at = ''
    return {
      addCookies: async () => {}, close: async () => {},
      newPage: async () => ({
        goto: async (url: string) => { at = url; return { ok: () => true } }, url: () => at, emulateMedia: async () => {}, pdf: () => this.page(this),
      }),
    }
  }
}
const launch = vi.fn<() => Promise<FakeBrowser>>()
vi.mock('playwright-core', () => ({ chromium: { launch } }))

const good = async () => Buffer.from('%PDF-')
const dying = async (browser: FakeBrowser) => { browser.crash(); throw new Error(DIED) }

describe('the browser behind the PDFs', () => {
  let renderPdf: typeof import('../../server/utils/pdf').renderPdf
  let started: FakeBrowser[]
  const browsers = (...pages: ((browser: FakeBrowser) => Promise<Buffer>)[]) => {
    for (const page of pages) launch.mockImplementationOnce(async () => { started.push(new FakeBrowser(page)); return started.at(-1)! })
  }
  beforeEach(async () => {
    vi.resetModules()
    launch.mockReset()
    started = []
    renderPdf = (await import('../../server/utils/pdf')).renderPdf
  })

  it('starts a new one at once after a crash between two PDFs', async () => {
    browsers(good, good)
    await renderPdf('/print/a', undefined)
    await renderPdf('/print/a', undefined)
    expect(launch).toHaveBeenCalledTimes(1)
    started[0]!.crash()
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    expect(launch).toHaveBeenCalledTimes(2)
  })

  it('makes a PDF once more when the browser died on it, also when the browser’s own notice comes later', async () => {
    browsers(dying, good)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    started[1]!.crash(false)
    browsers(good)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    expect(launch).toHaveBeenCalledTimes(3)
  })

  it('tries only once more, and the next PDF starts afresh', async () => {
    browsers(dying, dying, good)
    await expect(renderPdf('/print/a', undefined)).rejects.toThrow(DIED)
    expect(launch).toHaveBeenCalledTimes(2)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    expect(launch).toHaveBeenCalledTimes(3)
  })

  it('does not try again when the page itself failed', async () => {
    browsers(async () => { throw new Error('boom') })
    await expect(renderPdf('/print/a', undefined)).rejects.toThrow('boom')
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('tells an installation without Chromium from a browser that failed to start', async () => {
    launch.mockRejectedValueOnce(new Error('browserType.launch: Executable doesn\'t exist at /ms-playwright/x'))
    await expect(renderPdf('/print/a', undefined)).rejects.toThrow(/^pdf_no_browser$/)
    launch.mockRejectedValueOnce(new Error('browserType.launch: out of memory'))
    await expect(renderPdf('/print/a', undefined)).rejects.toThrow('out of memory')
    browsers(good)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
  })
})
