import { twoFactorCodeSchema } from '../../schemas'
import { loginWithCode } from '../../services/auth'

/**
 * The sign-in's second step: the code of the authenticator app or a Wiederherstellungs-Code, for the account whose
 * password was right a moment ago (the session's pendingLogin; 401 login_code_expired without one or after
 * LOGIN_CODE_MINUTES – the sign-in starts over). A wrong code is 401 login_code_invalid and counts like a wrong password
 * (401 login_locked once the account is locked, which also ends the waiting sign-in). Counted with the sign-in's attempts
 * per address (failures only; 429 login_rate_limited).
 */
export default defineServiceHandler(async (event) => {
  const body = await readValidatedBody(event, twoFactorCodeSchema.parse)
  const address = loginAddress(event)
  const pending = (await getUserSession(event)).secure?.pendingLogin
  const result = pending
    ? loginWithCode(useDb(), pending.userId, pending.at, body.code)
    : { ok: false as const, reason: 'expired' as const }
  if (result.ok !== true) {
    loginFailed(address)
    const reason = result.ok === false ? result.reason : 'invalid'
    if (reason !== 'invalid') await clearUserSession(event)
    const code = (result.ok === false ? result.lock : undefined)
      ?? { locked: 'login_locked', left: 'account_left', invalid: 'login_code_invalid', expired: 'login_code_expired' }[reason]
    throw createError({ statusCode: 401, statusMessage: code, data: { code } })
  }
  return startUserSession(event, result.user)
})
