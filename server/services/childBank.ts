import { eq } from 'drizzle-orm'
import { isValidIsoDate } from '../../shared/domain/dates'
import { can } from '../../shared/domain/permissions'
import { ibanError, maskIban, normalizeIban } from '../../shared/domain/personnel'
import type { IsoDate } from '../../shared/domain/types'
import type { ChildBankDto, ChildBankInput } from '../../shared/types/api'
import type { Db } from '../db/client'
import { childBankDetails, users } from '../db/schema'
import { loadEditableChild } from '../lib/childRecord'
import type { ChildActor, ChildViewer } from '../lib/childViewer'
import { ServiceError } from '../lib/errors'
import { readableChild } from './children'

/**
 * „Bankdaten“ of a child: one row per child in a table of its own, protected like the staff's „Lohn und Steuer“ – only
 * for children.bank, never at the tablet, never part of the record, its printout or any list. The IBAN leaves the
 * server masked; the full one only by `childIban`, which its route logs every time.
 */

const EMPTY: ChildBankInput = {
  paymentMethod: '', accountHolder: '', iban: '', bic: '', bankName: '', debtorNumber: '', mandateReference: '', mandateValidFrom: null,
}
const FIELDS = Object.keys(EMPTY) as (keyof ChildBankInput)[]

/** Whether the viewer sees the Bankdaten: children.bank, in the office only. */
export function seesBankDetails(viewer: Pick<ChildViewer, 'permissions' | 'onTablet'>): boolean {
  return !viewer.onTablet && can(viewer.permissions, 'children.bank')
}

function assertBankRight(viewer: Pick<ChildViewer, 'permissions' | 'onTablet'>): void {
  if (!seesBankDetails(viewer)) throw new ServiceError(403, 'forbidden')
}

const rowOf = (db: Db, childId: number) => db.select().from(childBankDetails).where(eq(childBankDetails.childId, childId)).get()

/** The Bankdaten of a child the viewer may read, the IBAN masked (all empty while nothing is stored). */
export function getBankDetails(db: Db, viewer: ChildViewer, childId: number, today: IsoDate): ChildBankDto {
  assertBankRight(viewer)
  readableChild(db, viewer, childId, today)
  const row = rowOf(db, childId)
  const { iban, ...rest } = EMPTY
  const values = Object.fromEntries((Object.keys(rest) as (keyof typeof rest)[]).map(key => [key, row?.[key] ?? rest[key]])) as unknown as typeof rest
  const by = row?.updatedBy == null ? null : db.select({ name: users.username }).from(users).where(eq(users.id, row.updatedBy)).get()?.name ?? null
  return { ...values, ibanMasked: maskIban(row?.iban ?? iban), stamp: { updatedAt: row?.updatedAt ?? null, updatedBy: by } }
}

/** The full IBAN ('' = none). The caller logs it every time. */
export function childIban(db: Db, viewer: ChildViewer, childId: number, today: IsoDate): string {
  assertBankRight(viewer)
  readableChild(db, viewer, childId, today)
  return rowOf(db, childId)?.iban ?? ''
}

/**
 * The Bankdaten as they are to be stored: trimmed, IBAN and BIC upper case without spaces. Empty values are always fine;
 * a wrong IBAN is refused (400 iban_invalid), a date that is none as well (400 invalid_date).
 */
function checkedBank(input: ChildBankInput): ChildBankInput {
  if (ibanError(input.iban)) throw new ServiceError(400, 'iban_invalid')
  if (input.mandateValidFrom && !isValidIsoDate(input.mandateValidFrom)) throw new ServiceError(400, 'invalid_date')
  return {
    paymentMethod: input.paymentMethod.trim(), accountHolder: input.accountHolder.trim(), iban: normalizeIban(input.iban),
    bic: normalizeIban(input.bic), bankName: input.bankName.trim(), debtorNumber: input.debtorNumber.trim(),
    mandateReference: input.mandateReference.trim(), mandateValidFrom: input.mandateValidFrom || null,
  }
}

/**
 * Replaces the Bankdaten; needs children.edit besides children.bank (403 forbidden) and a record that can still be
 * changed (`loadEditableChild`). When every value is empty the row goes.
 */
export function setBankDetails(
  db: Db, actor: ChildActor, facilityId: number, childId: number, input: ChildBankInput, today: IsoDate, now: Date = new Date(),
): void {
  assertBankRight(actor)
  if (!can(actor.permissions, 'children.edit')) throw new ServiceError(403, 'forbidden')
  loadEditableChild(db, actor, facilityId, childId, today, now)
  const values = checkedBank(input)
  if (FIELDS.every(key => !values[key])) {
    db.delete(childBankDetails).where(eq(childBankDetails.childId, childId)).run()
    return
  }
  const stored = { ...values, updatedAt: now.toISOString(), updatedBy: actor.id }
  db.insert(childBankDetails).values({ childId, ...stored }).onConflictDoUpdate({ target: childBankDetails.childId, set: stored }).run()
}

/** How many of the fields are filled (the move dialog). */
export function bankCount(db: Db, childId: number): number {
  const row = rowOf(db, childId)
  return row ? FIELDS.filter(key => row[key]).length : 0
}

/** Copies the Bankdaten to the new record of a move, with their stamp. */
export function copyBankDetails(db: Db, fromChildId: number, toChildId: number): void {
  const row = rowOf(db, fromChildId)
  if (row) db.insert(childBankDetails).values({ ...row, childId: toChildId }).run()
}
