// „Rückgängig“ / „Wiederholen“ in the Dienstplan (user decision 2026-12-14): shared by the plan page and the server
// (server/services/planUndo.ts).

/** Steps the plan page remembers (like Word; the oldest goes first). */
export const MAX_UNDO_STEPS = 50

/** How long the server keeps a step: leaving the plan page clears the history anyway; the daily run deletes older ones. */
export const PLAN_UNDO_TTL_HOURS = 12

/**
 * The most a step may take (its stored rows as JSON, in characters, about bytes): a bigger edit (e.g. „Nur Dienste
 * löschen“ for a large facility's month with long notes) is made but not remembered, and the page says so.
 */
export const MAX_UNDO_STEP_SIZE = 2_000_000

/** The most all steps of one account may take together; the oldest go first. */
export const MAX_UNDO_USER_SIZE = 20_000_000

/**
 * The request header with which the plan page asks a plan edit to be remembered for „Rückgängig“ (any value): the same
 * routes called elsewhere (Kalender, Zeiterfassung) remember nothing.
 */
export const PLAN_UNDO_HEADER = 'x-plan-undo'
