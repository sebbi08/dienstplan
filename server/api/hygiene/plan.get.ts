import { getHygienePlan } from '../../services/hygiene'

/** „Hygieneplan“ → Bereiche und Aufgaben of the active facility. */
export default defineServiceHandler(async (event) => {
  const editor = await requirePermission(event, 'hygiene.edit', { facility: 'active' })
  return getHygienePlan(useDb(), editor.facilityId)
})
