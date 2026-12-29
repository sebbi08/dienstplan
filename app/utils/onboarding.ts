/** The steps of a checklist under their Abschnitte, in their order (a repeated Abschnitt further down stays a block of its own). */
export function onboardingBlocks<T extends { section: string }>(steps: readonly T[]): { section: string; steps: T[] }[] {
  const blocks: { section: string; steps: T[] }[] = []
  for (const step of steps) {
    const last = blocks.at(-1)
    if (last && last.section === step.section) last.steps.push(step)
    else blocks.push({ section: step.section, steps: [step] })
  }
  return blocks
}
