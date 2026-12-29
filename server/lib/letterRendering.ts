/**
 * The letters whose print page the server itself is opening right now, for the PDF copy (renderPdf in this process). That
 * opening is no printout: the route that renders logs the print itself, and only once the letter is made. Kept here and
 * not told by the request, so nobody can leave out a log entry with a header or a query.
 */
const rendering = new Map<number, number>()

/** Runs `work` (the rendering of the letter's page) as the server's own opening. */
export async function asServerRendering<T>(letterId: number, work: () => Promise<T>): Promise<T> {
  rendering.set(letterId, (rendering.get(letterId) ?? 0) + 1)
  try {
    return await work()
  }
  finally {
    const left = (rendering.get(letterId) ?? 1) - 1
    if (left > 0) rendering.set(letterId, left)
    else rendering.delete(letterId)
  }
}

export const isServerRendering = (letterId: number): boolean => rendering.has(letterId)
