import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The Nuxt alias, for the app utilities that import the shared domain.
  resolve: {
    alias: {
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
      '~': fileURLToPath(new URL('./app', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The second step is off by default (server/services/twoFactor.ts twoFactorEnabled); the tests run it switched on.
    env: { NUXT_TWO_FACTOR: 'on' },
    // Password and backup hashing use scrypt with N = 2^17 (a quarter second here, several times that on a CI runner),
    // and several tests sign in many times: the 5 s default is too tight there.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
