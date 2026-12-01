<script setup lang="ts">
import { de } from '~/locales/de'
import { TABLET_START_PATH, tabletBackAction } from '~/utils/tabletBack'

/**
 * „← Zurück“ and „Start“ at the top left of every tablet page but the start page: the tablet runs as a home-screen app
 * without the browser's back button. „Zurück“ goes to the previous page of the app, or to the start page when there is
 * none (after opening the app or a reload of the first page, see tabletBackAction); „Start“ always to the start page.
 * Both only navigate: they never lock themselves, and the page guards ask about unsaved changes first as always. The
 * rules of the way apply: the unlock stays on the start page, leaving the plan editor ends the editing (navigationLocks).
 */
const router = useRouter()
const route = useRoute()
const { editingPlan } = useChildRights()

async function back() {
  const action = tabletBackAction({ historyState: window.history.state, current: route, editingPlan: editingPlan.value })
  if (action === 'back') router.back()
  else await navigateTo(TABLET_START_PATH)
}
</script>

<template>
  <nav :aria-label="de.terminal.tabletNav" class="flex items-center gap-2">
    <UButton
      size="lg" color="neutral" variant="outline" icon="i-lucide-arrow-left" class="min-h-11 min-w-11"
      :label="de.terminal.back" :aria-label="de.terminal.backLabel" @click="back"
    />
    <UButton
      size="lg" color="neutral" variant="outline" icon="i-lucide-house" class="min-h-11 min-w-11"
      :label="de.nav.tabletStart" :aria-label="de.terminal.toStart" @click="navigateTo(TABLET_START_PATH)"
    />
  </nav>
</template>
