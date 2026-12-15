import type { IsoDate } from './types'

/**
 * Sperrvermerk „Verarbeitung eingeschränkt“ (Art. 18 DSGVO) on a child record or a personnel file: the Träger sets it
 * with a reason (e.g. „Richtigkeit wird geprüft“, „Löschung abgelehnt, Daten für Rechtsansprüche aufbewahrt“) and lifts
 * it. While it is set, only the Träger changes the record; for children the record is hidden from staff and the tablet.
 */
export interface RestrictionDto {
  /** Since this day. */
  on: IsoDate
  reason: string
  /** The Träger who set it (name at the time). */
  by: string
}

export const RESTRICTION_REASON_MAX = 500

/** The mark of a row, null when it is not set. */
export function restrictionOf(row: { restrictedOn: string | null; restrictedReason: string; restrictedBy: string }): RestrictionDto | null {
  return row.restrictedOn === null ? null : { on: row.restrictedOn, reason: row.restrictedReason, by: row.restrictedBy }
}
