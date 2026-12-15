<script setup lang="ts">
/**
 * The unlock bar on the Bögen's printouts at the tablet (they have no layout): „← Zurück“ to the record, who unlocked,
 * „Sperren“, and the lock time running as on the child pages – the tablet locks and goes to the start page after it, so
 * a printout left on the screen goes too. Never printed; nothing for the office's accounts.
 */
const { user } = useUserSession()
const onTablet = computed(() => user.value?.role === 'terminal')
</script>

<template>
  <div v-if="onTablet" class="sticky top-0 z-40 border-b border-gray-200 bg-white print:hidden">
    <TerminalTabletUnlockBar />
  </div>
</template>
