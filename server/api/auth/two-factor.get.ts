import { twoFactorState } from '../../services/twoFactor'

/** The own account's second sign-in step (also while it must be set up). */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowTwoFactorSetup: true })
  return twoFactorState(useDb(), user.id)
})
