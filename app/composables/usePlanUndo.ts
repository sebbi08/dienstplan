import { PLAN_UNDO_HEADER } from '#shared/domain/planUndo'
import type { PlanUndoResultDto, PlanUndoStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import {
  afterRedo, afterUndo, dropLast, emptyHistory, entryOf, isMacPlatform, pushEdit, shortcutText, tooLargeHistory, undoLabelText,
  undoRefusal, type UndoHistory,
} from '~/utils/planUndo'

type FetchOptions = NonNullable<Parameters<typeof $fetch>[1]>
/** Makes a plan edit's request (with the header) and hands its step on. */
export type PlanUndoSend = <T>(url: string, options?: FetchOptions) => Promise<T>

/** What the requests of one edit answered: their steps, and whether one was too big to be remembered. */
interface Collected {
  steps: PlanUndoStepDto[]
  tooLarge: boolean
}

/**
 * „Rückgängig“ / „Wiederholen“ of the plan page (app/utils/planUndo.ts): the history of this window, kept while the plan
 * page is open (also across months and group filters; the page clears it when it is left, a reload starts empty).
 * `send` makes a plan edit's request so that the server remembers it; `group` makes one history entry of several
 * requests (new times and a new group of one entry) – only of those made with the `send` it hands over. While an edit
 * or an undo is on its way, undo and redo wait (`busy`): the history is only changed in the order things happened.
 */
export function usePlanUndo() {
  const history = useState<UndoHistory>('plan-undo-history', emptyHistory)
  const replaying = useState('plan-undo-replaying', () => false)
  const pending = useState('plan-undo-pending', () => 0)
  const mac = useState('plan-undo-mac', () => false)
  const toast = useToast()

  function remember({ steps, tooLarge }: Collected): void {
    if (tooLarge) {
      history.value = tooLargeHistory()
      toast.add({ title: de.planUndo.tooLargeToast, color: 'warning' })
      return
    }
    const entry = entryOf(steps)
    if (entry) history.value = pushEdit(history.value, entry)
  }

  async function request<T>(url: string, options: FetchOptions, into: Collected): Promise<T> {
    pending.value++
    try {
      const result = await $fetch<T & PlanUndoResultDto>(url, {
        ...options, headers: { ...(options.headers as Record<string, string> | undefined), [PLAN_UNDO_HEADER]: '1' },
      } as never)
      const answer = result as PlanUndoResultDto | undefined
      if (answer?.undoStep) into.steps.push(answer.undoStep)
      if (answer?.undoTooLarge) into.tooLarge = true
      return result
    }
    finally {
      pending.value--
    }
  }

  /** A plan edit's request, remembered for „Rückgängig“ when it changed something. */
  async function send<T>(url: string, options: FetchOptions = {}): Promise<T> {
    const collected: Collected = { steps: [], tooLarge: false }
    try {
      return await request<T>(url, options, collected)
    }
    finally {
      remember(collected)
    }
  }

  /** Several requests as one entry of the history (what went through is remembered even when a later one fails). */
  async function group(run: (send: PlanUndoSend) => Promise<void>): Promise<void> {
    const collected: Collected = { steps: [], tooLarge: false }
    try {
      await run((url, options = {}) => request(url, options, collected))
    }
    finally {
      remember(collected)
    }
  }

  /** Whether the tooltips name ⌘ instead of Strg (read once the page runs in the browser). */
  function detectPlatform(): void {
    const agent = navigator as Navigator & { userAgentData?: { platform?: string } }
    mac.value = isMacPlatform(agent.userAgentData?.platform || navigator.platform || '')
  }

  const busy = computed(() => replaying.value || pending.value > 0)
  const canUndo = computed(() => history.value.done.length > 0)
  const canRedo = computed(() => history.value.undone.length > 0)
  const undoTitle = computed(() => {
    const entry = history.value.done.at(-1)
    if (entry) return de.planUndo.undoTitle(undoLabelText(entry.label), shortcutText(false, mac.value))
    return history.value.tooLarge ? de.planUndo.tooLarge : de.planUndo.nothingToUndo
  })
  const redoTitle = computed(() => {
    const entry = history.value.undone.at(-1)
    return entry ? de.planUndo.redoTitle(undoLabelText(entry.label), shortcutText(true, mac.value)) : de.planUndo.nothingToRedo
  })

  /**
   * Undoes (redoes) the last edit and reloads the plan (`refresh`); nothing while an edit or another undo is on its way.
   * A refused step leaves the history as undoRefusal says, with its message.
   */
  async function replay(redo: boolean, refresh: () => Promise<unknown>): Promise<void> {
    const entry = redo ? history.value.undone.at(-1) : history.value.done.at(-1)
    if (!entry || busy.value) return
    replaying.value = true
    try {
      await $fetch(`/api/plan/${redo ? 'redo' : 'undo'}`, { method: 'POST', body: { ids: entry.ids } })
      history.value = redo ? afterRedo(history.value) : afterUndo(history.value)
      const text = undoLabelText(entry.label)
      toast.add({ title: redo ? de.planUndo.redone(text) : de.planUndo.undone(text), color: 'success', icon: redo ? 'i-lucide-redo' : 'i-lucide-undo' })
    }
    catch (error) {
      if (errorCode(error) === 'facility_changed') return
      const refusal = undoRefusal(error, redo, errorMessage)
      if (refusal.drop) history.value = dropLast(history.value, redo, refusal.drop)
      toast.add({ title: refusal.text, color: 'error' })
    }
    finally {
      replaying.value = false
    }
    await refresh()
  }

  return {
    history, busy, send, group, canUndo, canRedo, undoTitle, redoTitle, detectPlatform,
    undo: (refresh: () => Promise<unknown>) => replay(false, refresh),
    redo: (refresh: () => Promise<unknown>) => replay(true, refresh),
    clear: () => {
      history.value = emptyHistory()
    },
  }
}
