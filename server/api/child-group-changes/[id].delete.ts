import { todayIso } from '../../../shared/domain/dates'
import { idParams } from '../../schemas'
import { ageLimitCells, ageLimitWarnings } from '../../services/ageLimits'
import { capacityCells, capacityWarnings } from '../../services/capacityWarnings'
import { childOfGroupChange, deleteGroupChange } from '../../services/childGroupChanges'
import { childSubject, logAccess } from '../../services/accessLog'

/**
 * Deletes a planned group change until the day before it takes effect; `capacityWarnings` names the group the child
 * then stays in longer when that takes it over its Höchstzahl Kinder, `ageLimitWarnings` that group's age limits it
 * takes over in the coming twelve months.
 */
export default defineServiceHandler(async (event) => {
  const manager = await requireChildPermission(event, 'children.manage')
  const { id } = await getValidatedRouterParams(event, idParams.parse)
  const db = useDb()
  const today = todayIso()
  const childId = childOfGroupChange(db, manager.facilityId, id)
  const before = capacityCells(db, manager.facilityId, childId, today)
  const ageBefore = ageLimitCells(db, manager.facilityId, childId, today)
  deleteGroupChange(db, manager.facilityId, id, today)
  if (childId !== null) logAccess(db, manager, { action: 'child.change', subject: childSubject(db, childId), detail: 'Gruppenwechsel gelöscht', objectId: id, always: true })
  // The delete found the change, so its child is known.
  return {
    ok: true,
    capacityWarnings: capacityWarnings(db, manager, manager.facilityId, childId!, before, today),
    ageLimitWarnings: ageLimitWarnings(db, manager, manager.facilityId, childId!, ageBefore, today),
  }
})
