// „Kinderakte drucken“: the sections the printout of one child's record can show (docs/BETRIEB.md „Kinderakte
// drucken“). The dialog in the record ticks them, the print page carries them in its address (`?sections=…`, left out
// when all are ticked), the server sends only the ticked ones.

/** The sections in the order of the sheet. */
export const CHILD_PRINT_SECTIONS = ['master', 'contacts', 'health', 'family', 'consents', 'notes', 'school'] as const
export type ChildPrintSection = typeof CHILD_PRINT_SECTIONS[number]

/** The address part of the chosen sections: comma separated in the sheet's order. */
const SECTIONS_PATTERN = new RegExp(`^(?:${CHILD_PRINT_SECTIONS.join('|')})(?:,(?:${CHILD_PRINT_SECTIONS.join('|')}))*$`)

/**
 * The sections a `sections` value names, in the sheet's order and each once; left out or empty = all of them. Null for
 * anything else (an unknown name, a wrong separator): the server answers 400 then, the page shows its error.
 */
export function parseChildPrintSections(value: string | undefined | null): ChildPrintSection[] | null {
  if (value === undefined || value === null || value === '') return [...CHILD_PRINT_SECTIONS]
  if (!SECTIONS_PATTERN.test(value)) return null
  const named = new Set(value.split(','))
  return CHILD_PRINT_SECTIONS.filter(section => named.has(section))
}

/** The query of the print page for the chosen sections: '' when all are chosen (the plain address), else `?sections=…`. */
export function childPrintSearch(sections: readonly ChildPrintSection[]): string {
  const chosen = CHILD_PRINT_SECTIONS.filter(section => sections.includes(section))
  return chosen.length === CHILD_PRINT_SECTIONS.length ? '' : `?sections=${chosen.join(',')}`
}
