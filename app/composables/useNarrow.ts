/**
 * Whether the screen is a phone's (narrower than 768 px, Tailwind's `md`): null until mounted (the server does not know
 * the width – CSS `md:`/`max-md:` classes cover the first paint), then true or false, following a rotation.
 */
export function useNarrow() {
  const narrow = ref<boolean | null>(null)
  let query: MediaQueryList | null = null
  const update = (event: MediaQueryListEvent) => {
    narrow.value = event.matches
  }
  onMounted(() => {
    query = window.matchMedia('(max-width: 767.98px)')
    narrow.value = query.matches
    query.addEventListener('change', update)
  })
  onBeforeUnmount(() => query?.removeEventListener('change', update))
  return narrow
}
