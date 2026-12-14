<script setup lang="ts">
import { IDLE_WARNING_MINUTES, idleDeadline } from '#shared/domain/loginSecurity'
import { de } from '~/locales/de'

/**
 * „Bist du noch da?“ IDLE_WARNING_MINUTES before the sign-out after an hour without activity (accounts with child or
 * personnel records, server/lib/session.ts). „Angemeldet bleiben“ sends a request of the person, which counts as
 * activity. Before it shows (and at the end) the page asks the session for its last activity, so work in another tab
 * keeps it hidden; once the server ended the session, that question answers 401 and app/plugins/sessionEnd.client.ts
 * goes to the login page with the reason.
 */
const { session, fetch: fetchSession, clear } = useUserSession()
const lastActivity = useState<number>('last-activity', () => Date.now())
const pageFacility = usePageFacility()
const open = ref(false)
const minutesLeft = ref(IDLE_WARNING_MINUTES)
const staying = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let asking = false

const deadline = () => idleDeadline(session.value?.lastActiveAt, lastActivity.value)

async function check() {
  if (asking) return
  const left = deadline() - Date.now()
  if (left > IDLE_WARNING_MINUTES * 60_000) {
    open.value = false
    return
  }
  // Ask the session first: another tab may have been active (GET /api/_auth/session counts as no activity).
  asking = true
  try {
    await fetchSession()
  }
  finally {
    asking = false
  }
  const fresh = deadline() - Date.now()
  minutesLeft.value = Math.max(1, Math.ceil(fresh / 60_000))
  open.value = fresh <= IDLE_WARNING_MINUTES * 60_000
}

async function stay() {
  staying.value = true
  try {
    // A request of the person (not marked as background): the server writes the activity.
    await $fetch('/api/auth/two-factor')
    lastActivity.value = Date.now()
    await fetchSession()
    open.value = false
  }
  catch {
    // A 401 (already signed out) is handled by app/plugins/sessionEnd.client.ts.
  }
  finally {
    staying.value = false
  }
}

async function logoutNow() {
  open.value = false
  await clear()
  pageFacility.value = null
  await navigateTo('/login')
}

onMounted(() => {
  timer = setInterval(check, 20_000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <UModal v-model:open="open" :title="de.idle.title" :dismissible="false" :close="false">
    <template #body>
      <p class="text-sm" data-testid="idle-warning">{{ de.idle.text(minutesLeft) }}</p>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton color="neutral" variant="outline" :label="de.idle.logout" @click="logoutNow" />
        <UButton :loading="staying" :label="de.idle.stay" @click="stay" />
      </div>
    </template>
  </UModal>
</template>
