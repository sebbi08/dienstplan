import { handbookPageAccess, handbookPagePath, type HandbookPageKind } from '#shared/domain/handbookAccess'

/**
 * The handbook's own page guard (defence in depth beside the global auth middleware): the three pages name themselves in
 * their page meta (`handbook: 'handbook' | 'guide' | 'print'`), so the rule is bound to the matched page whatever
 * spelling of the address was typed. The handbook and its printouts only for Träger and Leitung, the staff guide also for
 * a linked employee, never the tablet (shared/domain/handbookAccess.ts).
 */
export default defineNuxtRouteMiddleware((to) => {
  const { user } = useUserSession()
  if (!user.value) return navigateTo('/login')
  const kind = to.meta.handbook as HandbookPageKind | undefined
  if (!kind) return
  const allowed = handbookPageAccess(handbookPagePath(kind, to.params.chapter), {
    role: user.value.role, employeeId: user.value.employeeId ?? null,
  })
  if (allowed === false) return navigateTo(user.value.role === 'terminal' ? '/terminal' : '/')
})
