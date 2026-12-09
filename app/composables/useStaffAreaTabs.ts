import type { SignRequestCountsDto } from '#shared/types/api'
import { staffAreaTabs } from '~/utils/areaTabs'

/**
 * The tab bar of Mitarbeitende (list, Bewerbungen & Hospitationen, Krankheitstage, Unterschriften, Unfälle) for the
 * account, with the overdue requests to sign and the new returns counted at „Unterschriften“ (loaded by the layout for
 * the menu).
 */
export function useStaffAreaTabs() {
  const { can } = useCan()
  const { data: counts } = useNuxtData<SignRequestCountsDto>('sign-overdue-count')
  return computed(() => staffAreaTabs(can, {
    signOverdue: counts.value?.overdue ?? 0,
    signReturns: (counts.value?.signReturned ?? 0) + (counts.value?.signDeclined ?? 0),
  }))
}
