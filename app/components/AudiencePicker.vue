<script setup lang="ts">
import {
  AUDIENCE_KEYS, AUDIENCE_LABELS, canonicalAudience, lockedAudienceKeys, mayGiveAudience, type AudienceKey, type AudienceViewer,
} from '#shared/domain/audience'
import { de } from '~/locales/de'

/**
 * „Wer sieht …?“ everywhere (Kontakte, Vorlagen, Bögen-Kategorien, Wissen, Notizen): one checkbox each for Leitung,
 * Gruppenleitung, Mitarbeitende (phone or own computer) and Tablet; „Träger“ is always checked and disabled. The boxes
 * the viewer cannot untick (shared/domain/audience.ts lockedAudienceKeys: for everyone but the Träger „Leitung“ and
 * their own) are checked and disabled as well – the server refuses the rest too. `description`: the hint under the
 * boxes (e.g. that the category's setting applies on top). `original`: the stored audience of the item being changed
 * (none for a new one). Editing never widens it on its own: an existing value is shown as it is, and one the viewer
 * could not give (the Träger's without „Leitung“) stays unchanged – all boxes disabled, saved as it was.
 */
const props = defineProps<{
  label: string; viewer: AudienceViewer; description?: string; disabled?: boolean; original?: readonly AudienceKey[] | null
}>()
const model = defineModel<AudienceKey[]>({ required: true })

const locked = computed(() => lockedAudienceKeys(props.viewer))
/** An existing audience the viewer may not change (only the Träger can): kept exactly as stored. */
const frozen = computed(() => !!props.original && !mayGiveAudience(props.viewer, props.original))
const id = useId()

// A new item: the locked boxes are part of what is sent. An existing one keeps what it has (never „Leitung“ added).
watch([model, locked, () => props.original], () => {
  if (props.original) return
  if (locked.value.some(key => !model.value.includes(key))) model.value = canonicalAudience([...model.value, ...locked.value])
}, { immediate: true })

function toggle(key: AudienceKey, checked: boolean | 'indeterminate') {
  model.value = canonicalAudience(checked === true ? [...model.value, key] : model.value.filter(other => other !== key))
}
</script>

<template>
  <fieldset :aria-describedby="description ? `${id}-hint` : undefined">
    <legend class="text-sm font-medium text-gray-900">{{ label }}</legend>
    <div class="mt-1 flex flex-wrap gap-x-5">
      <UCheckbox :model-value="true" disabled :label="de.audience.provider" class="min-h-11 items-center" :title="de.audience.providerAlways" />
      <UCheckbox
        v-for="key in AUDIENCE_KEYS" :key="key" :model-value="model.includes(key)" :label="AUDIENCE_LABELS[key]"
        :disabled="disabled || frozen || locked.includes(key)" :title="frozen ? de.audience.frozen : locked.includes(key) ? de.audience.locked : undefined"
        class="min-h-11 items-center" @update:model-value="checked => toggle(key, checked)"
      />
    </div>
    <p v-if="frozen" class="mt-1 text-xs text-amber-700">{{ de.audience.frozen }}</p>
    <p v-if="description" :id="`${id}-hint`" class="mt-1 text-xs text-gray-500">{{ description }}</p>
  </fieldset>
</template>
