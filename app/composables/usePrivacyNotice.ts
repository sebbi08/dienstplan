import type { PrivacyNotice } from '#shared/domain/privacyNotice'

/**
 * The link to the Träger's privacy notice (GET /api/privacy-notice, no session needed): null until loaded and when no
 * address is set. Loaded in the browser only, so the tablet's offline copy of its start page carries no answer, and a
 * failed request just shows no link. One fetch per page load (key `privacy-notice`); the settings refresh it on save.
 */
export function usePrivacyNotice() {
  const { data } = useFetch<PrivacyNotice | null>('/api/privacy-notice', {
    key: 'privacy-notice', server: false, default: () => null, watch: false,
  })
  return computed(() => (data.value?.url ? { url: data.value.url, label: data.value.label } : null))
}
