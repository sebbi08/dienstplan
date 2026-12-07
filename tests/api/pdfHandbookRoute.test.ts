import type { H3Event } from 'h3'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { PDF_PATH } from '../../server/utils/pdf'
import type { Role, SessionUser } from '../../shared/types/api'

/**
 * GET /api/pdf for the handbook's printouts: the handbook (/print/handbook/alle and every chapter) only for Träger and
 * Leitung, the staff guide (/print/handbook/mitarbeitende) also for an account with a linked employee – refused with 403
 * before anything is rendered. Other print paths go on to the renderer as before. (The guard of the route itself,
 * requireUser, is stubbed: who signs in is not the question here.)
 */
const renderPdf = vi.fn(async () => Buffer.from('%PDF'))
vi.stubGlobal('defineServiceHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUser', async (event: FakeEvent) => event.user)
vi.stubGlobal('getValidatedQuery', async (event: FakeEvent, parse: (value: unknown) => unknown) => parse(event.query))
vi.stubGlobal('PDF_PATH', PDF_PATH)
vi.stubGlobal('renderPdf', renderPdf)
vi.stubGlobal('getRequestHeader', () => 'session=x')
vi.stubGlobal('setResponseHeaders', () => {})
vi.stubGlobal('createError', (input: { statusCode: number; data: { code: string } }) => Object.assign(new Error(input.data.code), input))

interface FakeEvent { user: SessionUser; query: Record<string, string> }
type Handler = (event: H3Event) => Promise<unknown>
let handler: Handler
beforeAll(async () => {
  handler = (await import('../../server/api/pdf.get')).default as Handler
}, 60_000)

const user = (role: Role, employeeId: number | null): SessionUser =>
  ({ id: 1, username: 'u', role, employeeId, mustChangePassword: false, facilityId: 1 }) as SessionUser

async function status(role: Role, employeeId: number | null, path: string): Promise<number> {
  renderPdf.mockClear()
  try {
    await handler({ user: user(role, employeeId), query: { path, name: 'Handbuch' } } as unknown as H3Event)
    expect(renderPdf).toHaveBeenCalledOnce()
    return 200
  }
  catch (error) {
    expect(renderPdf).not.toHaveBeenCalled()
    return (error as { statusCode: number }).statusCode
  }
}

describe('GET /api/pdf for the handbook', () => {
  it('renders the handbook and its chapters only for Träger and Leitung', async () => {
    for (const path of ['/print/handbook/alle', '/print/handbook/kinder']) {
      expect(await status('provider', null, path), path).toBe(200)
      expect(await status('admin', 4, path), path).toBe(200)
      expect(await status('group_lead', 4, path), path).toBe(403)
      expect(await status('observer', 4, path), path).toBe(403)
    }
  })

  it('renders the staff guide for accounts with a linked employee and for Träger and Leitung', async () => {
    const path = '/print/handbook/mitarbeitende'
    expect(await status('observer', 4, path)).toBe(200)
    expect(await status('group_lead', 4, path)).toBe(200)
    expect(await status('provider', null, path)).toBe(200)
    expect(await status('observer', null, path)).toBe(403)
  })

  it('judges every spelling the router accepts like the plain address', async () => {
    for (const path of ['/print/handbook/alle/', '/print/Handbook/alle', '/print/handbook/ALLE', '/print/handbook/Kinder/']) {
      expect(PDF_PATH.test(path), path).toBe(true)
      expect(await status('observer', 4, path), path).toBe(403)
      expect(await status('admin', null, path), path).toBe(200)
    }
    expect(await status('observer', null, '/print/handbook/Mitarbeitende/')).toBe(403)
    expect(await status('observer', 4, '/print/handbook/Mitarbeitende/')).toBe(200)
  })

  it('leaves the other print paths to the renderer and the page (as before)', async () => {
    expect(await status('observer', 4, '/print/2026/12')).toBe(200)
  })
})
