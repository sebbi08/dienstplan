import { LOGIN_CODE_MINUTES } from '../../../shared/domain/loginSecurity'
import { loginSchema } from '../../schemas'
import { login } from '../../services/auth'

/**
 * The sign-in with user name and password. With the second step set up the session only remembers that the password was
 * right (server-only, LOGIN_CODE_MINUTES) and the answer asks for the code (POST /api/auth/login-code); otherwise the
 * account is signed in (startUserSession).
 */
export default defineServiceHandler(async (event) => {
  const body = await readValidatedBody(event, loginSchema.parse)
  const result = login(useDb(), body.username, body.password)
  if (result.ok === 'code') {
    await replaceUserSession(event, { secure: { pendingLogin: { userId: result.userId, at: new Date().toISOString() } } }, {
      maxAge: LOGIN_CODE_MINUTES * 60,
    })
    return { twoFactor: true as const }
  }
  if (!result.ok) {
    const code = { locked: 'login_locked', left: 'account_left', invalid: 'login_invalid', expired: 'login_code_expired' }[result.reason]
    throw createError({ statusCode: 401, statusMessage: code, data: { code } })
  }
  return startUserSession(event, result.user)
})
