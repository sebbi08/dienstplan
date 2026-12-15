<script setup lang="ts">
import { parseIsoDate, todayIso } from '#shared/domain/dates'
import { BACKGROUND_HEADERS } from '#shared/domain/loginSecurity'
import { KEEP_ALIVE_MIN_SECONDS, PLAN_EDITOR_QUERY, STATUS_POLL_SECONDS, unlockDeadline } from '#shared/domain/tablet'
import type { TabletUnlockStatusDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import { isChildPagePath, isPlanPagePath, isTabletChildPrintPath } from '~/utils/routeAccess'
import { TABLET_START_PATH } from '~/utils/tabletBack'
import { countsAsUnlockUse, noLockPeriodsOn } from '~/utils/tabletLock'
import { noAutoLockNote, toNoLockPeriods } from '~/utils/tabletWindows'

/**
 * Shown at the tablet instead of the menu while a child page is open, and on the start page while a person has unlocked
 * it (there „Sperren (‹Name›)“; going back to the start page keeps the unlock): who unlocked it and "Sperren". Tapping, typing
 * and scrolling count as use - not on the start page, where everybody stamps and signs and the windows without the
 * automatic lock do not apply either; the tablet locks itself once the lock time has passed without use (and on waking up
 * after it), and tells the server about use at most every KEEP_ALIVE_MIN_SECONDS. After a page reload the lock time
 * starts afresh (the server keeps its own time and refuses with 403 tablet_locked when that has run out).
 * Every STATUS_POLL_SECONDS it asks the server whether the unlock still holds, so a lock from elsewhere (shorter lock
 * time, another device unlocked, PIN or employment ended) shows at once, without waiting for the next touch.
 * While something on the page is unsaved (e.g. an observation form), „Sperren“ asks first, and shortly before the lock
 * time runs out a notice asks to tap and save (the lock itself never waits: the child data must go off the screen).
 * In the facility's windows without the automatic lock (from the status, see unlockDeadline) the lock time does not run;
 * from a window's end it counts again (max(last use, window end) + lock time), as on the server. „Sperren“, another
 * person unlocking and the status poll end the unlock as always; the bar names the window's end meanwhile.
 * A person whose own account may edit this facility's plan gets „Dienstplan bearbeiten“ here: the plan editor runs with
 * this unlock and shows this bar too (the windows do not apply then: the server sends none). Locking there goes back
 * to the start page as well.
 */
const { unlock, adopt, lock, planEdit, startPlanEdit } = useChildRights()
const router = useRouter()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()
const status = computed(() => (unlock.value?.unlocked ? unlock.value : null))

let lastUse = 0
let lastKeepAlive = 0
let timer: ReturnType<typeof setTimeout> | undefined
let warnTimer: ReturnType<typeof setTimeout> | undefined
let warnedFor = -1
let poll: ReturnType<typeof setInterval> | undefined
let ending = false
/** The lock is on its way to the server (the button says „Sperren…“). */
const locking = ref(false)

const lockMs = () => (status.value?.lockMinutes ?? 0) * 60_000
/** The facility's windows without the automatic lock (from the last status): the lock waits for their end. */
const periods = computed(() => noLockPeriodsOn(route.path, toNoLockPeriods(status.value?.noLockPeriods ?? [])))
/** While the plan is edited: the end of the editing session however much it is used (PLAN_EDIT_MAX_MINUTES). */
const planEditEnd = () => {
  const endsAt = status.value?.planEdit?.endsAt
  return endsAt ? Date.parse(endsAt) : Number.POSITIVE_INFINITY
}
const deadline = () => Math.min(unlockDeadline(lastUse, lockMs(), periods.value), planEditEnd())
/** How long before the lock the notice about unsaved changes comes: a minute, at most half the lock time. */
const warnMs = () => Math.min(60_000, lockMs() / 2)

/** „ohne automatische Sperre bis …“ while a window runs; looked at again at the next window start or end (no polling). */
const note = ref<string | null>(null)
let noteTimer: ReturnType<typeof setTimeout> | undefined
function updateNote() {
  clearTimeout(noteTimer)
  if (ending) {
    note.value = null
    return
  }
  const now = Date.now()
  note.value = noAutoLockNote(periods.value, now)
  const next = periods.value.flatMap(period => [period.from, period.until]).filter(moment => moment > now).sort((a, b) => a - b)[0]
  if (next !== undefined) noteTimer = setTimeout(updateNote, next - now + 50)
}

/** Re-arms the notice for the current deadline; shows it once per period without use while something is unsaved. */
function armWarning() {
  clearTimeout(warnTimer)
  if (ending) return
  const remaining = deadline() - warnMs() - Date.now()
  if (remaining > 0) {
    warnTimer = setTimeout(armWarning, remaining)
    return
  }
  if (warnedFor === lastUse || Date.now() >= deadline()) return
  warnedFor = lastUse
  if (hasUnsavedChanges()) toast.add({ title: de.terminal.idleUnsavedWarning, color: 'warning', icon: 'i-lucide-lock', duration: warnMs() })
  // A touch moves the deadline: look again once this period would have ended.
  warnTimer = setTimeout(armWarning, Math.max(1000, deadline() - Date.now()))
}

/** „Sperren“: asks first while something on the page is unsaved. */
async function lockByHand() {
  if (hasUnsavedChanges() && !await confirm(de.terminal.lockUnsavedConfirm, { confirmLabel: de.terminal.lockDiscard, danger: true })) return
  end(true)
}

/**
 * Locks (unless already locked) and goes back to the tablet's start page; runs once. Locked while leaving the child
 * pages for another page (the middleware locks then, see lockOnLeave), the tablet stays on that page.
 */
async function end(sendLock: boolean) {
  if (ending) return
  ending = true
  clearTimeout(timer)
  clearTimeout(warnTimer)
  clearTimeout(noteTimer)
  clearInterval(poll)
  if (sendLock) {
    // „Sperren…“ while the first try is on its way; unconfirmed, it is sent again (the start page says so).
    locking.value = true
    await lock()
  }
  if (unlockedPage(router.currentRoute.value.path)) await navigateTo('/terminal')
}

/**
 * The pages a lock takes back to the start page: the child pages and, while the plan is edited, the plan editor. On the
 * start page (this bar shows there while a person has unlocked it, see unlockBarShown) the tablet stays where it is.
 */
const unlockedPage = (path: string) => isChildPagePath(path) || isPlanPagePath(path)
/** The start page: no „Zurück“/„Start“ there, and „Sperren“ names the person („Sperren (‹Name›)“). */
const onStartPage = computed(() => route.path === TABLET_START_PATH)

/**
 * „Dienstplan bearbeiten“ (only for a person whose own account may edit this facility's plan): the plan of this month
 * opens as the editor with that person's rights, with this unlock; leaving it, „Sperren“ and the lock time end it.
 */
const startingPlanEdit = ref(false)
async function editPlan() {
  if (startingPlanEdit.value) return
  startingPlanEdit.value = true
  try {
    await startPlanEdit()
    const today = parseIsoDate(todayIso())
    await navigateTo({ path: `/plan/${today.year}/${today.month}`, query: { [PLAN_EDITOR_QUERY]: '1' } })
  }
  catch (error) {
    // 403 tablet_locked is handled by the tabletLocked plugin.
    if (errorCode(error) !== 'tablet_locked') toast.add({ title: errorMessage(error), color: 'error' })
  }
  finally {
    startingPlanEdit.value = false
  }
}
// Offered again on a child page if leaving it was cancelled (unsaved changes): starting once more changes nothing. Not
// on a Bogen's printout (its bar is for going back and locking).
const offerPlanEdit = computed(() => planEdit.value !== null && isChildPagePath(route.path) && !isTabletChildPrintPath(route.path))

/** The server's view of the unlock; changes nothing there. `unlocked: false` ends the unlock here (watch below). */
async function pollStatus() {
  try {
    const next = await $fetch<TabletUnlockStatusDto>('/api/terminal/children/status', { headers: BACKGROUND_HEADERS })
    if (ending) return
    adopt(next)
    // A changed lock time applies at once; a lock from elsewhere needs no lock request from here.
    if (next.unlocked) check()
  }
  catch {
    // Without an answer the next poll, use or request decides.
  }
}

/**
 * Re-arms the timer for the current deadline (use only moves `lastUse`, so the timer is not reset on every event). Inside
 * a window without the automatic lock the deadline lies after the window's end, so the tablet does not lock by itself.
 */
function check() {
  clearTimeout(timer)
  if (ending) return
  const remaining = deadline() - Date.now()
  if (remaining <= 0) {
    end(true)
    return
  }
  timer = setTimeout(check, remaining)
  armWarning()
  updateNote()
}

async function keepAlive() {
  try {
    const next = await $fetch<TabletUnlockStatusDto>('/api/terminal/children/keep-alive', { method: 'POST' })
    // A changed lock time or changed rights apply at once.
    if (ending) return
    adopt(next)
    check()
  }
  catch {
    // 403 tablet_locked is handled by the tabletLocked plugin; other failures are retried with the next use after
    // KEEP_ALIVE_MIN_SECONDS (not at once, as scrolling fires many events).
  }
}

function onUse() {
  if (ending) return
  const now = Date.now()
  // A timer delayed by a sleeping device must not be outrun by the first touch after waking up.
  if (now >= deadline()) {
    end(true)
    return
  }
  // On the start page everybody stamps and signs: their taps do not keep this person's unlock alive (countsAsUnlockUse).
  if (!countsAsUnlockUse(route.path)) return
  lastUse = now
  if (now - lastKeepAlive >= KEEP_ALIVE_MIN_SECONDS * 1000) {
    lastKeepAlive = now
    keepAlive()
  }
}

function onVisibility() {
  if (document.visibilityState !== 'visible') return
  check()
  // Woken up within the lock time: whatever happened on the server meanwhile shows at once.
  if (!ending) void pollStatus()
}

// Locked from elsewhere (the plugin after 403 tablet_locked, or no status at all): back to the start page.
watch(status, (current) => {
  if (!current) end(false)
})
// To or from the start page: the windows apply there no more (or again), so the deadline is looked at afresh.
watch(onStartPage, () => check())

onMounted(() => {
  if (!status.value) {
    end(false)
    return
  }
  // The page has just loaded its data, which the server counts as use.
  lastUse = Date.now()
  lastKeepAlive = lastUse
  // Captured: scroll events do not bubble (a scrolled table or dialog counts too), and nothing can stop them on the way.
  window.addEventListener('pointerdown', onUse, { capture: true, passive: true })
  window.addEventListener('keydown', onUse, { capture: true, passive: true })
  window.addEventListener('scroll', onUse, { capture: true, passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  poll = setInterval(pollStatus, STATUS_POLL_SECONDS * 1000)
  check()
})

onBeforeUnmount(() => {
  ending = true
  clearTimeout(timer)
  clearTimeout(warnTimer)
  clearTimeout(noteTimer)
  clearInterval(poll)
  window.removeEventListener('pointerdown', onUse, { capture: true })
  window.removeEventListener('keydown', onUse, { capture: true })
  window.removeEventListener('scroll', onUse, { capture: true })
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <div class="mx-auto flex max-w-[1800px] flex-wrap items-center gap-3 px-4 py-2">
    <!-- „← Zurück“ and „Start“ (they never lock; the unlock stays on the start page, where this bar shows too). -->
    <TerminalTabletNav v-if="!onStartPage" />
    <span class="flex items-center gap-2 font-medium">
      <UIcon name="i-lucide-lock-open" class="size-5 text-amber-600" />
      {{ status ? de.terminal.unlockedAs(status.name) : '' }}
    </span>
    <span v-if="isPlanPagePath(route.path)" class="flex items-center gap-1 text-sm text-gray-600">
      <UIcon name="i-lucide-calendar-range" class="size-4" aria-hidden="true" /> {{ de.terminal.editPlan }}
    </span>
    <span v-if="note" class="flex items-center gap-1 text-sm text-gray-600">
      <UIcon name="i-lucide-clock" class="size-4" aria-hidden="true" /> {{ note }}
    </span>
    <!-- The consenting colleagues' emergency contacts, reachable from every unlocked page (the server checks the unlock). -->
    <span class="ml-auto"><TerminalStaffEmergencyContacts compact /></span>
    <UButton
      v-if="offerPlanEdit" size="lg" color="neutral" variant="outline" icon="i-lucide-calendar-range"
      :label="de.terminal.editPlan" :loading="startingPlanEdit" @click="editPlan"
    />
    <UButton
      size="lg" color="warning" icon="i-lucide-lock" class="min-h-11" :loading="locking"
      :label="locking ? de.terminal.locking : onStartPage && status ? de.terminal.lockAs(status.name) : de.terminal.lock"
      @click="lockByHand"
    />
  </div>
</template>
