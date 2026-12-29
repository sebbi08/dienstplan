import type { OnboardingStepKind } from '#shared/domain/onboarding'
import { de } from '~/locales/de'

/** From this many steps on, lists show their Abschnitte closed at first (a phone stays quick with 100 steps). */
export const ONBOARDING_MANY_STEPS = 15

/** A person to choose, marked when they cannot sign (neither an account nor a PIN). */
export const onboardingPersonLabel = (person: { name: string; noAccess?: boolean }): string => (person.noAccess ? de.onboarding.personNoAccess(person.name) : person.name)

/**
 * The steps of a checklist under their Abschnitte, in their order (a repeated Abschnitt further down stays a block of its
 * own); the „Bestätigung“ at the end is a block of its own.
 */
export function onboardingBlocks<T extends { section: string; kind: OnboardingStepKind }>(steps: readonly T[]): { section: string; steps: T[] }[] {
  const blocks: { section: string; steps: T[] }[] = []
  for (const step of steps) {
    const section = step.kind === 'confirmation' ? de.onboarding.confirmation : step.section
    const last = blocks.at(-1)
    if (last && last.section === section && last.steps[0]!.kind === step.kind) last.steps.push(step)
    else blocks.push({ section, steps: [step] })
  }
  return blocks
}
