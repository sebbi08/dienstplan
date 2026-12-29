<script setup lang="ts">
import { CHILD_PRINT_SECTIONS, childPrintSearch, type ChildPrintSection } from '#shared/domain/childPrint'
import { de } from '~/locales/de'

/**
 * „Kinderakte drucken“: which sections go on the printout (all ticked to begin with); opens the print view in a new
 * tab, which prints or saves a PDF like the other child printouts. Only in the office – the record shows the button
 * nowhere at the tablet, and the server refuses it there too.
 */
const props = defineProps<{ childId: number }>()
const open = defineModel<boolean>('open', { required: true })
const p = de.childPrint
const { rights } = useChildRights()
/** „Familie“ is offered only to those who see it (the server leaves it out for everyone else anyway). */
const offered = computed(() => CHILD_PRINT_SECTIONS.filter(section => section !== 'family' || !!rights.value?.isManager))

const chosen = reactive(Object.fromEntries(CHILD_PRINT_SECTIONS.map(section => [section, true])) as Record<ChildPrintSection, boolean>)
// Each opening starts with every section ticked again.
watch(open, (value) => {
  if (value) for (const section of CHILD_PRINT_SECTIONS) chosen[section] = true
})
const sections = computed(() => offered.value.filter(section => chosen[section]))
const printUrl = computed(() => {
  const all = sections.value.length === offered.value.length
  return `/print/children/record/${props.childId}${childPrintSearch(all ? CHILD_PRINT_SECTIONS : sections.value)}`
})
</script>

<template>
  <UModal v-model:open="open" :title="p.dialogTitle">
    <template #body>
      <div class="space-y-3">
        <p class="text-sm text-gray-600">{{ p.dialogHint }}</p>
        <p v-if="rights?.isManager" class="text-sm text-amber-800">{{ p.restrictedHint }}</p>
        <div class="grid gap-1">
          <UCheckbox v-for="section in offered" :key="section" v-model="chosen[section]" class="min-h-11 items-center" :label="p.sections[section]" />
        </div>
        <p v-if="!sections.length" class="text-sm text-amber-800" role="alert">{{ p.noneChosen }}</p>
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" class="min-h-11" :label="de.common.cancel" @click="open = false" />
          <UButton
            class="min-h-11" icon="i-lucide-printer" :label="p.open" :to="sections.length ? printUrl : undefined" target="_blank"
            :disabled="!sections.length" @click="open = false"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
