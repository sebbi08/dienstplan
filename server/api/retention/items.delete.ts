import { todayIso } from '../../../shared/domain/dates'
import { checkpointWal } from '../../db/client'
import { retentionItemSchema } from '../../schemas'
import { deleteRetentionItem } from '../../services/retentionOverview'

/** The Träger deletes one due item of the retention overview, `key` in the body; answers the rows deleted. */
export default defineServiceHandler(async (event): Promise<{ deleted: number }> => {
  const provider = await requirePermission(event, 'retention.delete', { facility: 'none' })
  const { key } = await readValidatedBody(event, retentionItemSchema.parse)
  let deleted: number | undefined
  try {
    deleted = deleteRetentionItem(useDb(), provider, key, todayIso())
    return { deleted }
  }
  finally {
    // The deleted rows must not linger in the write-ahead log – also when old rows stopped halfway (the months before
    // the failing one stay deleted).
    if (deleted === undefined || deleted > 0) checkpointWal(useSqlite())
  }
})
