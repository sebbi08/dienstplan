import { startTwoFactorSetup } from '../../../services/twoFactor'

/** „Zweiten Anmeldeschritt einrichten“: a new secret with its QR code, until a code from the app confirms it. */
export default defineServiceHandler(async (event) => {
  const user = await requireUser(event, { allowTwoFactorSetup: true })
  return startTwoFactorSetup(useDb(), user)
})
