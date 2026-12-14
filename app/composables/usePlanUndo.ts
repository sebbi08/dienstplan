import { PLAN_UNDO_HEADER } from '#shared/domain/planUndo'
import type { PlanUndoResultDto, PlanUndoStepDto } from '#shared/types/api'
import { de } from '~/locales/de'
import { errorCode, errorMessage } from '~/utils/errors'
import {
  afterRedo, afterUndo, dropLast, emptyHistory, entryOf, pushEdit, undoLabelText, undoRefusal, type UndoHistory,
} from '~/utils/planUndo'

type FetchOptions = NonNullable<Parameters<typeof $fetch>[1]>

/**
 * „Rückgängig“ / „Wiederholen“ of the plan page (app/utils/planUndo.ts): the history of this window, kept while the plan
 * page is open (also across months and group filters; the page clears it when it is left, a reload starts empty).
 * `send` makes a plan edit's request so that the server remembers it; `group` makes one history entry of several
 * requests (new times and a new group of one entry).
 */
export function usePlanUndo() {
  const history = useState<UndoHistory>('plan-undo-history', emptyHistory)
  const busy = useState('plan-undo-busy', () => false)
  const toast = useToast()
  /** The steps of the edit running in `group` (null: none running). */
  let collecting: PlanUndoStepDto[] | null = null

  function remember(steps: PlanUndoStepDto[]): void {
    const entry = entryOf(steps)
    if (entry) history.value = pushEdit(history.value, entry)
  }

  /** A plan edit's request, remembered for „Rückgängig“ when it changed something. */
  async function send<T>(url: string, options: FetchOptions = {}): Promise<T> {
    const result = await $fetch<T & PlanUndoResultDto>(url, {
      ...options, headers: { ...(options.headers as Record<string, string> | undefined), [PLAN_UNDO_HEADER]: '1' },
    } as never)
    const step = (result as PlanUndoResultDto | undefined)?.undoStep
    if (step) {
      if (collecting) collecting.push(step)
      else remember([step])
    }
    return result
  }

  /** Several requests as one entry of the history (what went through is remembered even when a later one fails). */
  async function group(run: () => Promise<void>): Promise<void> {
    collecting = []
    try {
      await run()
    }
    finally {
      const steps = collecting
      collecting = null
      remember(steps)
    }
  }

  const canUndo = computed(() => history.value.done.length > 0)
  const canRedo = computed(() => history.value.undone.length > 0)
  const undoTitle = computed(() => {
    const entry = history.value.done.at(-1)
    return entry ? de.planUndo.undoTitle(undoLabelText(entry.label)) : de.planUndo.nothingToUndo
  })
  const redoTitle = computed(() => {
    const entry = history.value.undone.at(-1)
    return entry ? de.planUndo.redoTitle(undoLabelText(entry.label)) : de.planUndo.nothingToRedo
  })

  /**
   * Undoes (redoes) the last edit and reloads the plan (`refresh`). A step that can never succeed any more (changed since,
   * gone, no longer kept) leaves the history with its own message; another refusal leaves it there.
   */
  async function replay(redo: boolean, refresh: () => Promise<unknown>): Promise<void> {
    const entry = redo ? history.value.undone.at(-1) : history.value.done.at(-1)
    if (!entry || busy.value) return
    busy.value = true
    try {
      await $fetch(`/api/plan/${redo ? 'redo' : 'undo'}`, { method: 'POST', body: { ids: entry.ids } })
      history.value = redo ? afterRedo(history.value) : afterUndo(history.value)
      const text = undoLabelText(entry.label)
      toast.add({ title: redo ? de.planUndo.redone(text) : de.planUndo.undone(text), color: 'success', icon: redo ? 'i-lucide-redo' : 'i-lucide-undo' })
    }
    catch (error) {
      if (errorCode(error) === 'facility_changed') return
      const refusal = undoRefusal(error, redo, errorMessage)
      if (refusal.drop) history.value = dropLast(history.value, redo)
      toast.add({ title: refusal.text, color: 'error' })
    }
    finally {
      busy.value = false
    }
    await refresh()
  }

  return {
    history, busy, send, group, canUndo, canRedo, undoTitle, redoTitle,
    undo: (refresh: () => Promise<unknown>) => replay(false, refresh),
    redo: (refresh: () => Promise<unknown>) => replay(true, refresh),
    clear: () => {
      history.value = emptyHistory()
    },
  }
}
