import type { ChildFormsDto, PrintTemplateDto } from '#shared/types/api'

/**
 * The child's observation forms and PDF observations (with the viewer's rights and the templates to start a Bogen
 * from), shared by the record's sections „Beobachtungen“ and „Elterngespräche“ (one request), and `openRequest`: a
 * form the meetings section asks the „Beobachtungen“ section to open (it clears the request once it handled it), and
 * `openPdfRequest` the same for a PDF observation („PDF öffnen“).
 */
export function useChildForms(childId: number) {
  const { data, refresh } = useFetch<ChildFormsDto>(`/api/children/${childId}/forms`, {
    key: `child-forms-${childId}`, default: () => ({ forms: [], pdfs: [], canCreate: false, templates: [] }),
  })
  const openRequest = useState<number | null>(`child-form-open-${childId}`, () => null)
  const openPdfRequest = useState<number | null>(`child-form-pdf-open-${childId}`, () => null)
  return { data, refresh, openRequest, openPdfRequest }
}

/**
 * The PDF templates a person who may start a Bogen for the child can fill as an observation („PDF-Vorlage“, „PDF
 * ausfüllen“): the facility's templates they see, as „Aus Vorlage ausfüllen“ lists them (account: with „Vorlagen:
 * ansehen“; the tablet as the tablet with the unlocking person's group). Empty for everyone else; loaded once needed.
 */
export function useObservationTemplates(childId: number) {
  const { data: forms } = useChildForms(childId)
  const { can } = useCan()
  const { onTablet } = useChildRights()
  const wanted = computed(() => !!forms.value?.canCreate && (onTablet.value || can('printTemplates.view')))
  const { data, execute, status } = useFetch<PrintTemplateDto[]>('/api/print-templates', {
    key: 'observation-pdf-templates', server: false, lazy: true, immediate: false, default: () => [], dedupe: 'defer',
  })
  watch(wanted, (on) => {
    if (on && status.value === 'idle') void execute()
  }, { immediate: true })
  const templates = computed(() => (wanted.value ? data.value ?? [] : []))
  return { templates }
}
