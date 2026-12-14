import { accountRedirect, isChildPagePath, isPlanEditorView, tabletMayOpen, unlockedChildRedirect } from '~/utils/routeAccess'
import { navigationLocks } from '~/utils/tabletLock'

export default defineNuxtRouteMiddleware(async (to, from) => {
  const { loggedIn, user } = useUserSession()
  // A page loaded after the session ended (idle, signed out elsewhere, 30 days): the login page says why
  // (server/middleware/pageActivity.ts noted it while the page renders).
  const ended = import.meta.server ? useRequestEvent()?.context.sessionEnded as string | undefined : undefined
  if (ended && to.path !== '/login') return navigateTo({ path: '/login', query: { ende: ended } })
  if (to.path === '/login') return loggedIn.value ? navigateTo('/') : undefined
  if (!loggedIn.value || !user.value) return navigateTo('/login')
  if (user.value.role === 'terminal') {
    const { unlock, editingPlan, refreshUnlock, lockOnLeave } = useChildRights()
    // The child pages only while a person has unlocked them (asked afresh, also on a full page load); a person with
    // „Nur Kinderzahlen“ only „Kinder heute“, everyone else never that page.
    if (isChildPagePath(to.path)) {
      await refreshUnlock()
      if (!unlock.value?.unlocked) return navigateTo('/terminal')
      const target = unlockedChildRedirect(to.path, unlock.value.countsOnly)
      return target ? navigateTo(target) : undefined
    }
    // A full page load of the plan editor's view asks whether a person edits the plan here („Dienstplan bearbeiten“):
    // then the page shows the editor and the lock bar. The „Dienstplan“ tile's view (no `?editor=1`) never asks, so a
    // reload of it never opens the editor.
    if (import.meta.server && isPlanEditorView(to.path, to.query)) await refreshUnlock()
    // Leaving the child pages or the unlocked start page for another page (e.g. the plan) ends the unlock, so it does not
    // stay alive behind the tablet's back; so does leaving the plan editor for anything but another month of it (also
    // for the start page). Back to the start page the unlock stays, with „Sperren (‹Name›)“ there (navigationLocks).
    const locks = navigationLocks({ from, to, unlocked: unlock.value?.unlocked === true, editingPlan: editingPlan.value })
    // Awaited: the next page must not load with the unlock still valid on the server (lockOnLeave).
    if (import.meta.client && locks) await lockOnLeave()
    return tabletMayOpen(to.path) ? undefined : navigateTo('/terminal')
  }
  const { can } = useCan()
  const target = accountRedirect(to.path, {
    mustChangePassword: user.value.mustChangePassword, twoFactor: user.value.twoFactor, can, role: user.value.role,
    employeeId: user.value.employeeId ?? null,
  })
  return target ? navigateTo(target) : undefined
})
