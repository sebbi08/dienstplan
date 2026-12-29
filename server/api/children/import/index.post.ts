import { CHILD_IMPORT_LIMITS } from '../../../../shared/domain/childImport'
import { checkpointWal } from '../../../db/client'
import { assertUploadLength } from '../../../lib/documentHttp'
import { childImportSchema } from '../../../schemas'
import { logAccess, NO_SUBJECT } from '../../../services/accessLog'
import { commitChildImport } from '../../../services/childImport'

/**
 * „Kinder übernehmen“, step 4 („Übernehmen“): the chosen rows checked again and created in one transaction (all or
 * none). One entry in the Zugriffsprotokoll per import, with the number of children (and of the sheets, when more than
 * one, and of the children with Bankdaten) – no names –, written in the same transaction. Leitung and Träger in the office (children.manage), never at the
 * tablet. The write-ahead log is folded afterwards (also after a refused import, whose pages were rolled back).
 */
export default defineServiceHandler(async (event) => {
  const actor = await requireChildPermission(event, 'children.manage', { office: true })
  assertUploadLength(getRequestHeader(event, 'content-length'), CHILD_IMPORT_LIMITS.maxBodyBytes, 'child_import_too_big')
  const body = await readValidatedBody(event, childImportSchema.parse)
  const sheets = 'sheets' in body ? body.sheets.length : 1
  try {
    return commitChildImport(useDb(), actor, actor.facilityId, body, new Date(), (tx, created, withBank) => logAccess(tx, actor, {
      action: 'child.import', subject: { ...NO_SUBJECT, facilityId: actor.facilityId },
      detail: (created === 1 ? '1 Kind angelegt' : `${created} Kinder angelegt`) + (sheets > 1 ? ` aus ${sheets} Tabellenblättern` : '')
        + (withBank > 0 ? `, davon ${withBank} mit Bankdaten` : ''),
    }))
  }
  finally {
    checkpointWal(useSqlite())
  }
})
