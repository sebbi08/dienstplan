import { isManager } from '#shared/domain/roles'
import { audienceOf, type Audience, type VisibilityDto, type VisibilityKey } from '#shared/domain/visibility'

/**
 * Who sees the data behind a badge (VisibilityBadge), from GET /api/visibility, shared by key and asked again on every
 * page. Only Leitung and Träger in the office ask. For everybody else, at the tablet, while loading and after an error
 * it is 'permission' („Nur mit Berechtigung“), which is always true.
 */
export function useVisibility() {
  const { user } = useUserSession()
  const { path } = useRoute()
  const leader = isManager(user.value?.role)
  const { data, status, refresh } = useFetch<VisibilityDto>('/api/visibility', { key: 'visibility', immediate: leader, watch: false, dedupe: 'defer' })
  // Several badges share one answer; going from one page with badges to the next would keep the old one.
  const askedAt = useState('visibility-page', () => path)
  onMounted(() => {
    if (!leader || askedAt.value === path) return
    askedAt.value = path
    void refresh()
  })
  const audience = (keys: readonly VisibilityKey[]): Audience => audienceOf(leader && status.value === 'success' ? data.value : null, keys)
  return { audience }
}

/**
 * Asks again after a save that changes who has a right (role, account, exceptions of a person): the badges on the other
 * tabs of the same page stay mounted. Without a badge on the page nothing is asked.
 */
export function useVisibilityRefresh() {
  const { user } = useUserSession()
  return async () => {
    if (isManager(user.value?.role)) await refreshNuxtData('visibility')
  }
}
