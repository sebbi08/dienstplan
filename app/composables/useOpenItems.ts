import type { MyOpenItemsDto } from '#shared/types/api'
import { openItemLinks, openItemsCount } from '~/utils/openItems'
import { openItemsWanted } from '~/utils/openItemsWanted'

/** The one shared fetch of „Offen für dich“ (GET /api/my/open-items). */
export const OPEN_ITEMS_KEY = 'my-open-items'

/**
 * „Offen für dich“ as the card on „Mein Dienstplan“, the button „Offen (n)“ on the plan page and the phone's menu button
 * show it – one source, so all count the same. Reads the shared data only; loading is the layout's
 * (useOpenItemsLoader). Nothing at the tablet.
 */
export function useOpenItems() {
  const { user } = useUserSession()
  const { data } = useNuxtData<MyOpenItemsDto>(OPEN_ITEMS_KEY)
  const links = computed(() => (data.value && user.value && user.value.role !== 'terminal' ? openItemLinks(data.value) : []))
  const count = computed(() => openItemsCount(links.value))
  return { links, count }
}

/**
 * Loads „Offen für dich“ once per page change, and only where it is shown: on phones (the menu button counts it) and on
 * the pages with the card or the button (`/my/plan/…`, `/plan/…`) – never on a desktop page without either, never at the
 * tablet. One fetch for everybody reading it (useOpenItems). Called once, by the layout.
 */
export function useOpenItemsLoader() {
  const { user } = useUserSession()
  const route = useRoute()
  const narrow = ref(false)
  const wanted = computed(() => openItemsWanted({ role: user.value?.role ?? null, path: route.path, narrow: narrow.value }))
  const { refresh } = useFetch<MyOpenItemsDto>('/api/my/open-items', { key: OPEN_ITEMS_KEY, immediate: false, watch: false, server: false })
  onMounted(() => {
    const query = window.matchMedia('(max-width: 767.98px)')
    narrow.value = query.matches
    query.addEventListener('change', (event) => {
      narrow.value = event.matches
    })
    if (wanted.value) refresh()
  })
  watch([() => route.fullPath, wanted], ([, now], [, before]) => {
    // A new page, or the phone width / an open-items page reached: load again (nothing while not shown).
    if (now && (import.meta.client)) refresh()
    else if (!now && before) clearNuxtData(OPEN_ITEMS_KEY)
  })
}
