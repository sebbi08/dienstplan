import type { ChildFormsDto, PrintTemplateDto } from '#shared/types/api'
import { observationStart, observationTemplatesKey } from '~/utils/forms'

/**
 * The child's observation forms and PDF observations (with the viewer's rights and the templates to start a Bogen
 * from), shared by the record's sections „Beobachtungen“ and „Elterngespräche“ (one request), and `openRequest`: a
 * form the meetings section asks the „Beobachtungen“ section to open (it clears the request once it handled it), and
 * `openPdfRequest` the same for a PDF observation („PDF öffnen“).
 */
export function useChildForms(childId: number) {
  const { data, refresh, error } = useFetch<ChildFormsDto>(`/api/children/${childId}/forms`, {
    key: `child-forms-${childId}`, default: () => ({ forms: [], pdfs: [], canCreate: false, templates: [] }),
  })
  const openRequest = useState<number | null>(`child-form-open-${childId}`, () => null)
  const openPdfRequest = useState<number | null>(`child-form-pdf-open-${childId}`, () => null)
  return { data, refresh, error, openRequest, openPdfRequest }
}

/**
 * The PDF templates a person who may start a Bogen for the child can fill as an observation („PDF-Vorlage“, also at
 * a parent meeting): the facility's templates they see, as „Aus Vorlage ausfüllen“ lists them (account: with „Vorlagen:
 * ansehen“; the tablet as the tablet with the unlocking person's group). Empty for everyone else; loaded once needed.
 * The list is kept per facility and per unlocking person (`observationTemplatesKey`): another person at the tablet or
 * another facility loads it afresh, and a failed load is tried again (`ensure`, e.g. when „Bogen anlegen“ is tapped).
 */
export function useObservationTemplates(childId: number) {
  const { data: forms } = useChildForms(childId)
  const { can } = useCan()
  const { user } = useUserSession()
  const { onTablet, unlock } = useChildRights()
  // At the tablet only while someone has unlocked it (the list depends on that person's home group).
  const wanted = computed(() => !!forms.value?.canCreate
    && (onTablet.value ? !!unlock.value?.unlocked : can('printTemplates.view')))
  const key = computed(() => observationTemplatesKey(
    user.value?.facilityId ?? null, onTablet.value, unlock.value?.unlocked ? unlock.value.employeeId : null,
  ))
  const { data, refresh, status } = useFetch<PrintTemplateDto[]>('/api/print-templates', {
    key, server: false, lazy: true, immediate: false, watch: false, default: () => [], dedupe: 'defer',
  })
  let loadedKey: string | null = null
  /** Loads the list for the current person unless it is there already (or loading); waits for it. */
  async function ensure(): Promise<void> {
    if (!wanted.value) return
    if (loadedKey === key.value && status.value !== 'error') {
      if (status.value === 'pending') await refresh({ dedupe: 'defer' })
      return
    }
    loadedKey = key.value
    await refresh()
  }
  watch([wanted, key], () => void ensure(), { immediate: true })
  // Only a finished load counts: after a person change Nuxt starts the new key with the previous person's list.
  const templates = computed(() => (wanted.value && status.value === 'success' ? data.value ?? [] : []))
  return { templates, ensure }
}

/**
 * Starting an observation („Bogen anlegen“ in „Beobachtungen“, „Bogen ausfüllen“ at a parent meeting): `start` waits
 * for the PDF templates (they load in the background; `starting` meanwhile) and says what to open (observationStart):
 * the choice „Bogen“ / „PDF-Vorlage“ (ChildFormKindDialog), the PDF or the Bogen dialog. `templates` are the PDF
 * templates, as useObservationTemplates.
 */
export function useObservationStart(childId: number) {
  const { data } = useChildForms(childId)
  const { templates, ensure } = useObservationTemplates(childId)
  const starting = ref(false)
  async function start(): Promise<'choose' | 'form' | 'pdf'> {
    starting.value = true
    try {
      await ensure()
    }
    finally {
      starting.value = false
    }
    return observationStart((data.value?.templates.length ?? 0) > 0, templates.value.length > 0)
  }
  return { templates, starting, start }
}
