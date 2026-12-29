import { randomBytes } from 'node:crypto'

/**
 * The server opening a letter's print page itself, for the PDF copy (renderPdf in this process). That opening is no
 * printout: the route that renders logs the print itself, and only once the letter is made. The page gets a cookie with a
 * random token for this one rendering, made and kept here: nobody else has it, so no request can leave out a log entry –
 * and a person opening the same letter at that moment is logged.
 */
const COOKIE = 'letter-rendering'
const rendering = new Map<string, number>()

/** Runs `work` (the rendering of the letter's page) with the person's cookies and the token of this rendering. */
export async function asServerRendering<T>(letterId: number, cookie: string | undefined, work: (cookie: string) => Promise<T>): Promise<T> {
  const token = randomBytes(24).toString('hex')
  rendering.set(token, letterId)
  try {
    return await work([cookie, `${COOKIE}=${token}`].filter(Boolean).join('; '))
  }
  finally {
    rendering.delete(token)
  }
}

/** Whether the request (its cookies) is the server's own rendering of this letter. */
export function isServerRendering(letterId: number, cookie: string | undefined): boolean {
  return (cookie ?? '').split(';').map(part => part.trim()).some(part =>
    part.startsWith(`${COOKIE}=`) && rendering.get(part.slice(COOKIE.length + 1)) === letterId)
}
