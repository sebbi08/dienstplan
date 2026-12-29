import { careFeeBatchQuery } from '../../../schemas'
import { careFeeLetterBatch, careFeeLetterLogDetail } from '../../../services/careFees'
import { childSubject, logAccess } from '../../../services/accessLog'

/**
 * Several printed letters for their common print page („Bescheinigungen drucken“; Leitung and Träger, office only). Each
 * is a printout of its child's data in the Zugriffsprotokoll, merged within minutes with the print that made it.
 */
export default defineServiceHandler(async (event) => {
  const viewer = await requireChildPermission(event, 'children.manage', { office: true })
  const { ids } = await getValidatedQuery(event, careFeeBatchQuery.parse)
  const db = useDb()
  const batch = careFeeLetterBatch(db, viewer, ids)
  db.transaction((tx) => {
    for (const letter of batch.letters) {
      logAccess(tx, viewer, { action: 'child.print', subject: childSubject(tx, letter.childId), objectId: letter.id, detail: careFeeLetterLogDetail(letter.year), merge: true })
    }
  })
  return batch
})
