<script setup lang="ts">
import type { VisibilityKey } from '#shared/domain/visibility'
import { visibilityLabel } from '~/utils/visibility'

/**
 * The badge with the lock at data only some see: „Nur Leitung und Träger“, or „Nur mit Berechtigung“ once anyone else in
 * the facility has the right. `right` is the server's check on the data (several: each of them opens it); `self` when the
 * person concerned sees it too, `own` when that person is the reader („Meine …“ pages). The block around it takes
 * RESTRICTED_TINT. Not on paper.
 */
const props = defineProps<{ right: VisibilityKey | VisibilityKey[]; self?: boolean; own?: boolean }>()
const { audience } = useVisibility()
const label = computed(() => visibilityLabel(audience([props.right].flat()), props.own ? 'own' : props.self ? 'withSelf' : 'only'))
</script>

<template>
  <span class="inline-flex max-w-full items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-xs font-medium text-gray-800 ring-1 ring-amber-300 print:hidden">
    <UIcon name="i-lucide-lock" class="size-3.5 shrink-0" />{{ label }}
  </span>
</template>
