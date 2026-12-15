import { todayIso } from '../../../shared/domain/dates'
import type { RetentionDeleteResult } from '../../../shared/types/api'
import { checkpointWal } from '../../db/client'
import { retentionDueSchema } from '../../schemas'
import { deleteDueItems } from '../../services/retentionOverview'

/**
 * „Alle fälligen löschen“: the Träger deletes the due items shown on the page (`keys`, at most 1000; old rows with the
 * `befores` shown); keys not due, gone or invalid are skipped and reported, old rows left for the next click too.
 */
export default defineServiceHandler(async (event): Promise<RetentionDeleteResult> => {
  const provider = await requirePermission(event, 'retention.delete', { facility: 'none' })
  const { keys, befores } = await readValidatedBody(event, retentionDueSchema.parse)
  try {
    return await deleteDueItems(useDb(), provider, keys, todayIso(), new Date(), { befores })
  }
  finally {
    // Always: the deleted rows must not linger in the write-ahead log – also when old rows went partly before a month
    // failed (that item counts as skipped, its earlier months are gone).
    checkpointWal(useSqlite())
  }
})
