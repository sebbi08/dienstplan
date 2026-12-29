import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The browser behind the PDFs (server/utils/pdf.ts) with a stand-in for Playwright: a crashed Chromium (killed for its
 * memory) must cost at most the PDF it was making.
 */
const DIED = 'page.goto: Target page, context or browser has been closed'
class FakeBrowser {
  alive = true
  private gone: (() => void)[] = []
  /** What happens while a page is opened (default: it opens). */
  opening: (browser: FakeBrowser) => Promise<void> = async () => {}
  constructor(private page: (browser: FakeBrowser) => Promise<Buffer>) {}
  on(_event: 'disconnected', run: () => void) { this.gone.push(run) }
  off(_event: 'disconnected', run: () => void) { this.gone = this.gone.filter(item => item !== run) }
  get listeners() { return this.gone.length }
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
      newPage: async () => {
        await this.opening(this)
        return {
          goto: async (url: string) => { at = url; return { ok: () => true } }, url: () => at, emulateMedia: async () => {}, pdf: () => this.page(this),
        }
      },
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
    await expect(renderPdf('/print/a', undefined)).rejects.toThrow('has been closed')
    expect(launch).toHaveBeenCalledTimes(2)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    expect(launch).toHaveBeenCalledTimes(3)
  })

  it('does not wait for a page that never opens because the browser died', async () => {
    const hanging = new FakeBrowser(good)
    hanging.opening = (browser) => { queueMicrotask(() => browser.crash()); return new Promise(() => {}) }
    launch.mockImplementationOnce(async () => hanging)
    browsers(good)
    expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
    expect(launch).toHaveBeenCalledTimes(2)
    // Only the listener that forgets a dead browser stays, not one per PDF.
    await renderPdf('/print/a', undefined)
    expect(started[0]!.listeners).toBe(1)
  })

  it('ends after the time limit when a page never opens in a living browser, and the next PDF works', async () => {
    vi.useFakeTimers()
    try {
      browsers(good)
      const first = renderPdf('/print/a', undefined)
      await first
      started[0]!.opening = () => new Promise(() => {})
      const stuck = expect(renderPdf('/print/a', undefined)).rejects.toThrow('pdf_timeout')
      await vi.advanceTimersByTimeAsync(120_000)
      await stuck
      started[0]!.opening = async () => {}
      expect((await renderPdf('/print/a', undefined)).toString()).toBe('%PDF-')
      expect(launch).toHaveBeenCalledTimes(1)
    }
    finally {
      vi.useRealTimers()
    }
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
