import type { Role } from '../../shared/types/api'

/**
 * Whether „Offen für dich“ is shown somewhere on the screen, so the layout loads it (useOpenItemsLoader): for a signed-in
 * account (never the tablet) on a phone (the menu button carries its count) or on a page that shows it – the card on
 * „Mein Dienstplan“ (`/my/plan/…`) or „Offen (n)“ on the plan (`/plan/…`).
 */
export function openItemsWanted(input: { role: Role | null; path: string; narrow: boolean }): boolean {
  if (input.role === null || input.role === 'terminal') return false
  return input.narrow || input.path.startsWith('/my/plan/') || input.path.startsWith('/plan/')
}
