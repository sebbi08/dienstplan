import { BACKGROUND_HEADERS } from '#shared/domain/loginSecurity'
import type { ChildRightsDto, TabletUnlockStatusDto } from '#shared/types/api'
import { REQUEST_TIMEOUT_MS } from '~/utils/offlineQueue'
import { adoptUnlockStatus, lockNeedsRetry, lockQueuedCookie, lockQueuedIn } from '~/utils/tabletLock'

/** The tablet's unlock as last reported by the server (null until asked); shared by the pages, the lock bar and the plugin. */
export function useTabletUnlock() {
  return useState<TabletUnlockStatusDto | null>('tablet-unlock', () => null)
}

/**
 * A lock the server has not confirmed yet (no answer, server error): the tablet sends it again until it has, and the
 * start page shows „Sperren…“ meanwhile. Until then the unlock – and with it „Dienstplan bearbeiten“ – may still hold on
 * the server; the plan pages never read the editor's data without the editor's own request, so the „Dienstplan“ tile
 * shows the released plan all the same.
 */
function useLockPending() {
  return useState<boolean>('tablet-lock-pending', () => false)
}

/**
 * A lock is queued: sent and not confirmed by the server yet (in flight or waiting for its next try). It wins over
 * whatever the server still says (adoptUnlockStatus): every page treats the tablet as locked, the start page shows
 * neither „Sperren (‹Name›)“ nor „Weiter als ‹Name›“. Kept in a cookie (lockQueuedCookie, no personal data), so a reload
 * or a restart of the home-screen app - and the server-side rendering - still knows it and sends the lock again.
 */
function useLockQueued() {
  return useState<boolean>('tablet-lock-queued', () =>
    lockQueuedIn(import.meta.server ? useRequestHeaders(['cookie']).cookie : document.cookie))
}

function setLockQueued(queued: boolean) {
  useLockQueued().value = queued
  if (import.meta.client) document.cookie = lockQueuedCookie(queued)
}

/** Between two tries of an unconfirmed lock. */
const LOCK_RETRY_MS = 3_000
let lockRetry: ReturnType<typeof setTimeout> | undefined
let lockInFlight = false
/** The queued lock was sent without anyone tapping „Sperren“ (offline reload): no „Sperren…“ banner for it. */
let quietLock = false

/**
 * Sends the lock of this tablet's unlock (only its own, the server knows it by the session) and, until the server has
 * confirmed it, again every LOCK_RETRY_MS. True when this try was confirmed. An answer that refuses it (no tablet
 * session any more) needs no retry: without the session there is no unlock to end. Queued from the first try on.
 */
async function sendLock(quiet = false): Promise<boolean> {
  const pending = useLockPending()
  clearTimeout(lockRetry)
  lockRetry = undefined
  quietLock = quiet
  setLockQueued(true)
  lockInFlight = true
  try {
    await $fetch<TabletUnlockStatusDto>('/api/terminal/children/lock', { method: 'POST', timeout: REQUEST_TIMEOUT_MS })
    pending.value = false
    setLockQueued(false)
    return true
  }
  catch (error) {
    const retry = lockNeedsRetry(error)
    pending.value = retry && !quietLock
    setLockQueued(retry)
    if (retry) lockRetry = setTimeout(() => void sendLock(quietLock), LOCK_RETRY_MS)
    return false
  }
  finally {
    lockInFlight = false
  }
}

/**
 * Sends a queued lock again unless it is on its way or waiting for its next try: after a reload or a restart of the app
 * (plugins/tabletLocked.client.ts) and whenever a page asks for the unlock while a lock is queued.
 */
export function resumePendingLock() {
  if (!import.meta.client || lockInFlight || lockRetry !== undefined || !useLockQueued().value) return
  void sendLock(quietLock)
}

/** A new unlock replaced every earlier one on the server: a lock still waiting to be sent must not end the new one. */
function lockConfirmed() {
  clearTimeout(lockRetry)
  lockRetry = undefined
  useLockPending().value = false
  setLockQueued(false)
}

/**
 * What the child pages may show: in the office the signed-in account's rights, at the tablet those of the person who
 * unlocked it (null while it is locked). The server checks every request as well.
 */
export function useChildRights() {
  const { user } = useUserSession()
  const unlock = useTabletUnlock()
  // On the server this forwards the tablet's cookie (the middleware asks for the status during a full page load).
  const requestFetch = useRequestFetch()
  const router = useRouter()
  const onTablet = computed(() => user.value?.role === 'terminal')

  const { can } = useCan()
  const rights = computed<ChildRightsDto | null>(() => {
    const current = user.value
    if (!current) return null
    // At the tablet the server's answer for the unlocking person (tabletUnlock.ts rightsOf, from their permissions).
    if (current.role === 'terminal') return unlock.value?.unlocked ? unlock.value.rights : null
    // In the office the account's own permissions, as the tablet's rights are built from the unlocking person's.
    return {
      canEdit: can('children.edit'),
      isManager: can('children.manage'),
      canMoveFacility: can('children.moveFacility'),
      showWaitlist: true,
      showFutureContracts: true,
    }
  })

  /**
   * „Dienstplan bearbeiten“ at the tablet: what the person who unlocked it may do in the plan, from their own account
   * (null: they may not, or the tablet is locked). The server checks every plan request as well.
   */
  const planEdit = computed(() => (onTablet.value && unlock.value?.unlocked ? unlock.value.planEdit : null))
  /** The tablet's plan pages show the editor: the person who unlocked it edits the plan now. */
  const editingPlan = computed(() => planEdit.value?.active === true)

  /** Starts editing the plan with the current unlock (the server checks the unlock and the person's account). */
  async function startPlanEdit() {
    unlock.value = await $fetch<TabletUnlockStatusDto>('/api/terminal/plan-edit', { method: 'POST' })
  }

  const lockQueued = useLockQueued()
  /** Takes the server's answer, unless a lock is queued: then the tablet stays locked (the lock wins). */
  function adopt(answer: TabletUnlockStatusDto) {
    unlock.value = adoptUnlockStatus(answer, lockQueued.value)
    if (lockQueued.value) resumePendingLock()
  }

  /**
   * Asks the server for the unlock and takes its answer (see adopt); returns it, or null without an answer (then the
   * tablet counts as locked; the start page is always reachable). While a lock is queued it is sent again instead.
   */
  async function refreshUnlock(): Promise<TabletUnlockStatusDto | null> {
    if (!onTablet.value) return null
    if (lockQueued.value) {
      unlock.value = { unlocked: false }
      resumePendingLock()
      return { unlocked: false }
    }
    try {
      // Asked on page changes and every minute (useRefreshOnTabletUnlock): never the person's activity.
      const answer = await requestFetch<TabletUnlockStatusDto>('/api/terminal/children/status', { headers: BACKGROUND_HEADERS })
      adopt(answer)
      return answer
    }
    catch {
      unlock.value = { unlocked: false }
      return null
    }
  }

  /**
   * Locks: the screen at once, the server as soon as it answers (sendLock retries until it has confirmed; meanwhile
   * `lockPending` shows „Sperren…“, unless `quiet`: nobody tapped „Sperren“, see startPageUnlockAction). Resolves after
   * the first try: true when the server confirmed it.
   */
  async function lock(options: { quiet?: boolean } = {}): Promise<boolean> {
    if (!onTablet.value) return true
    unlock.value = { unlocked: false }
    return sendLock(options.quiet ?? false)
  }

  /**
   * The tablet leaves the unlocked pages for another page (e.g. the plan, „Dokumente“): the unlock ends on the server
   * before that page loads (awaited, so a page that reads the unlock - e.g. Vorlagen limited to a group - never gets it;
   * retried until confirmed, see sendLock), and on the screen once that navigation is through - earlier, the lock bar
   * still on screen would take the tablet to its start page instead of where it is going.
   */
  async function lockOnLeave() {
    if (!onTablet.value) return
    const stop = router.afterEach(() => {
      stop()
      unlock.value = { unlocked: false }
    })
    await sendLock()
  }

  return {
    rights, onTablet, unlock, planEdit, editingPlan, startPlanEdit, refreshUnlock, adopt, lock, lockOnLeave,
    lockPending: useLockPending(), lockQueued, lockConfirmed,
  }
}
