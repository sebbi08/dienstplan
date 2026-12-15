import { todayIso } from '../../../shared/domain/dates'
import type { RetentionItemDeleteResult } from '../../../shared/types/api'
import { checkpointWal } from '../../db/client'
import { retentionItemSchema } from '../../schemas'
import { deleteRetentionItem } from '../../services/retentionOverview'

/**
 * The Träger deletes one due item of the retention overview, `key` in the body (old rows with the `before` shown);
 * answers the rows deleted, and `remaining` when old rows wait for the next click.
 */
export default defineServiceHandler(async (event): Promise<RetentionItemDeleteResult> => {
  const provider = await requirePermission(event, 'retention.delete', { facility: 'none' })
  const { key, before } = await readValidatedBody(event, retentionItemSchema.parse)
  let deleted: number | undefined
  try {
    const result = await deleteRetentionItem(useDb(), provider, key, todayIso(), new Date(), { before })
    deleted = result.deleted
    return result
  }
  finally {
    // The deleted rows must not linger in the write-ahead log – also when old rows stopped halfway (the months before
    // the failing one stay deleted).
    if (deleted === undefined || deleted > 0) checkpointWal(useSqlite())
  }
})
