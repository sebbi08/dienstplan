import type { MyTimeDto, StampAction } from '#shared/types/api'

/**
 * Clocking in or out for the signed-in employee (the stamp button on „Mein Dienstplan“: the desktop's stamping box and
 * the phone's „Heute“ card). After a refused stamp (e.g. stamped meanwhile on the tablet) the time is loaded again, so
 * the button shows the real state.
 */
export function useStamp(time: () => MyTimeDto, refresh: () => Promise<unknown>) {
  const run = useAction(refresh)
  const busy = ref(false)
  const action = computed<StampAction>(() => (time().clockedInSince === null ? 'in' : 'out'))

  async function stampNow() {
    busy.value = true
    try {
      const ok = await run(() => $fetch<unknown>('/api/my/time/stamp', { method: 'POST', body: { action: action.value } }))
      if (!ok) await refresh().catch(() => undefined)
    }
    finally {
      busy.value = false
    }
  }
  return { busy, action, stampNow }
}
