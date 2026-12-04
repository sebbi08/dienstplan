import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MyTimeDto } from '../../shared/types/api'

/**
 * The stamp button of „Mein Dienstplan“ (useStamp: the phone's „Heute“ card and the desktop's stamping box): the Nuxt
 * auto-imports are stubbed, useAction as the real one behaves (refresh after success, false after a refusal).
 */
const calls: { url: string; body: unknown }[] = []
let refuse = false
vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('$fetch', async (url: string, options: { body: unknown }) => {
  calls.push({ url, body: options.body })
  if (refuse) throw new Error('already_clocked_in')
})
vi.stubGlobal('useAction', (refresh: () => Promise<unknown>) => async (action: () => Promise<unknown>) => {
  try {
    await action()
    await refresh()
    return true
  }
  catch {
    return false
  }
})

const time = (clockedInSince: number | null) => ({ clockedInSince } as MyTimeDto)

describe('useStamp', () => {
  beforeEach(() => {
    calls.length = 0
    refuse = false
  })

  it('clocks in while not clocked in, out while clocked in', async () => {
    const { useStamp } = await import('../../app/composables/useStamp')
    const refresh = vi.fn(async () => {})
    const current = ref(time(null))
    const stamp = useStamp(() => current.value, refresh)
    expect(stamp.action.value).toBe('in')
    await stamp.stampNow()
    expect(calls).toEqual([{ url: '/api/my/time/stamp', body: { action: 'in' } }])
    expect(refresh).toHaveBeenCalledTimes(1)
    current.value = time(565)
    expect(stamp.action.value).toBe('out')
    expect(stamp.busy.value).toBe(false)
  })

  it('loads the time again after a refused stamp (e.g. stamped meanwhile at the tablet) and is not busy afterwards', async () => {
    const { useStamp } = await import('../../app/composables/useStamp')
    const refresh = vi.fn(async () => {})
    refuse = true
    const stamp = useStamp(() => time(565), refresh)
    const running = stamp.stampNow()
    expect(stamp.busy.value).toBe(true)
    await running
    expect(calls).toEqual([{ url: '/api/my/time/stamp', body: { action: 'out' } }])
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(stamp.busy.value).toBe(false)
  })
})
