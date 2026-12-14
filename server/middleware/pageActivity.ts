/**
 * A page loaded in the browser (not an API call, not a file of the app) counts as activity of the person for the
 * sign-out after an hour without activity (server/utils/auth.ts notePageActivity, server/lib/session.ts).
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET') return
  const path = event.path
  if (path.startsWith('/api/') || path.startsWith('/_') || path.startsWith('/__')) return
  if (!getHeader(event, 'accept')?.includes('text/html')) return
  await notePageActivity(event)
})
