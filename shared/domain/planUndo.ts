// „Rückgängig“ / „Wiederholen“ in the Dienstplan (user decision 2026-12-14): shared by the plan page and the server
// (server/services/planUndo.ts).

/** Steps the plan page remembers (like Word; the oldest goes first). */
export const MAX_UNDO_STEPS = 50

/** How long the server keeps a step: leaving the plan page clears the history anyway; the daily run deletes older ones. */
export const PLAN_UNDO_TTL_HOURS = 12

/**
 * The request header with which the plan page asks a plan edit to be remembered for „Rückgängig“ (any value): the same
 * routes called elsewhere (Kalender, Zeiterfassung) remember nothing.
 */
export const PLAN_UNDO_HEADER = 'x-plan-undo'
