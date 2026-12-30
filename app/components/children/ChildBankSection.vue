<script setup lang="ts">
import { formatIban, ibanError } from '#shared/domain/personnel'
import type { ChildBankDto, ChildBankInput, ChildRecordDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { orNull } from '~/utils/children'
import { formatDate } from '~/utils/format'

/**
 * „Bankdaten“ (children.bank; the page mounts it only then, never at the tablet). Nothing of them is in the record:
 * they are fetched when the section is opened, the IBAN masked by the server. „anzeigen“ and „Bearbeiten“ read the full
 * one, which the server logs every time.
 */
const props = defineProps<{ child: ChildRecordDto }>()
const t = de.childBank
const f = t.fields
const url = `/api/children/${props.child.id}/bank`
const bank = ref<ChildBankDto | null>(null)
const iban = ref<string | null>(null)
const load = async () => { bank.value = await $fetch<ChildBankDto>(url) }
const { busy, run } = useBusyAction()

const open = () => run(load)
function close() {
  editing.value = false
  iban.value = null
  bank.value = null
}
const readIban = async () => (await $fetch<{ iban: string }>(`${url}/iban`)).iban
const showIban = () => run(async () => { iban.value = await readIban() })

const editing = ref(false)
const form = reactive({
  paymentMethod: '', accountHolder: '', iban: '', bic: '', bankName: '', debtorNumber: '', mandateReference: '', mandateValidFrom: '',
})
let before = ''
const ibanWrong = ref(false)
useDirty(() => editing.value && JSON.stringify(form) !== before)
const startEdit = () => run(async () => {
  if (!bank.value) return
  const { ibanMasked, stamp: _, ...values } = bank.value
  Object.assign(form, { ...values, iban: ibanMasked ? formatIban(await readIban()) : '', mandateValidFrom: values.mandateValidFrom ?? '' })
  before = JSON.stringify(form)
  ibanWrong.value = false
  editing.value = true
})
async function save() {
  ibanWrong.value = ibanError(form.iban) !== null
  if (ibanWrong.value) return
  const body: ChildBankInput = { ...form, mandateValidFrom: orNull(form.mandateValidFrom) }
  const ok = await run(async () => {
    await $fetch<unknown>(url, { method: 'PUT', body })
    await load()
  }, de.common.saved)
  if (ok) {
    editing.value = false
    iban.value = null
  }
}

const rows = computed(() => {
  const data = bank.value
  if (!data) return []
  return [
    { key: 'paymentMethod', label: f.paymentMethod, value: data.paymentMethod },
    { key: 'accountHolder', label: f.accountHolder, value: data.accountHolder },
    { key: 'iban', label: f.iban, value: iban.value === null ? data.ibanMasked : formatIban(iban.value) },
    { key: 'bic', label: f.bic, value: data.bic },
    { key: 'bankName', label: f.bankName, value: data.bankName },
    { key: 'debtorNumber', label: f.debtorNumber, value: data.debtorNumber },
    { key: 'mandateReference', label: f.mandateReference, value: data.mandateReference },
    { key: 'mandateValidFrom', label: f.mandateValidFrom, value: data.mandateValidFrom ? formatDate(data.mandateValidFrom) : '' },
  ]
})
const isEmpty = computed(() => rows.value.every(row => row.value === ''))
</script>

<template>
  <ChildrenChildSection :title="t.title" :stamp="bank?.stamp" :can-edit="false" right="children.bank">
    <template #actions>
      <UButton v-if="!bank" size="xs" color="neutral" variant="outline" icon="i-lucide-eye" :label="t.open" :loading="busy" @click="open" />
      <template v-else-if="!editing">
        <UButton v-if="child.canEdit" size="xs" color="neutral" variant="outline" icon="i-lucide-pencil" :label="de.common.edit" :disabled="busy" @click="startEdit" />
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-eye-off" :label="t.close" @click="close" />
      </template>
    </template>
    <p class="text-xs text-gray-500">{{ t.hint }}</p>
    <template v-if="bank && !editing">
      <p v-if="isEmpty" class="text-sm text-gray-500">{{ t.none }}</p>
      <dl v-else class="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div v-for="row in rows" :key="row.key">
          <dt class="text-xs text-gray-500">{{ row.label }}</dt>
          <dd class="flex min-w-0 flex-wrap items-center gap-x-2">
            <span :class="row.key === 'iban' ? 'break-all font-mono tabular-nums' : ''">{{ row.value || t.empty }}</span>
            <template v-if="row.key === 'iban' && bank.ibanMasked">
              <UButton
                v-if="iban === null" size="xs" color="neutral" variant="ghost" icon="i-lucide-eye" :label="t.showIban" :aria-label="t.showIbanLabel"
                :disabled="busy" @click="showIban"
              />
              <UButton v-else size="xs" color="neutral" variant="ghost" icon="i-lucide-eye-off" :label="t.hideIban" :aria-label="t.hideIbanLabel" @click="iban = null" />
            </template>
          </dd>
        </div>
      </dl>
    </template>
    <form v-else-if="bank" class="grid gap-3 sm:grid-cols-2" autocomplete="off" @submit.prevent="save">
      <UFormField :label="f.paymentMethod">
        <UInput v-model="form.paymentMethod" maxlength="100" list="child-payment-methods" class="w-full" />
        <datalist id="child-payment-methods"><option v-for="item in t.paymentMethods" :key="item" :value="item" /></datalist>
      </UFormField>
      <UFormField :label="f.accountHolder"><UInput v-model="form.accountHolder" maxlength="200" class="w-full" /></UFormField>
      <UFormField :label="f.iban" :error="ibanWrong ? de.errors.iban_invalid : undefined">
        <UInput v-model="form.iban" maxlength="50" :placeholder="t.ibanPlaceholder" class="w-full font-mono" @blur="form.iban = formatIban(form.iban)" />
      </UFormField>
      <UFormField :label="f.bic"><UInput v-model="form.bic" maxlength="20" class="w-full font-mono" /></UFormField>
      <UFormField :label="f.bankName"><UInput v-model="form.bankName" maxlength="200" class="w-full" /></UFormField>
      <UFormField :label="f.debtorNumber"><UInput v-model="form.debtorNumber" maxlength="100" class="w-full" /></UFormField>
      <UFormField :label="f.mandateReference"><UInput v-model="form.mandateReference" maxlength="100" class="w-full" /></UFormField>
      <UFormField :label="f.mandateValidFrom"><DateTextInput :label="f.mandateValidFrom" v-model="form.mandateValidFrom" class="w-full" /></UFormField>
      <div class="flex gap-2 sm:col-span-2">
        <UButton type="submit" :label="de.common.save" :loading="busy" :disabled="busy" />
        <UButton type="button" color="neutral" variant="ghost" :label="de.common.cancel" @click="editing = false" />
      </div>
    </form>
  </ChildrenChildSection>
</template>
