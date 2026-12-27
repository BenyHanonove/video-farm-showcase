import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { AuthStore } from '@auth/composables/auth.store'
import { authProvider } from '@auth/providers/auth.provider'

describe('AuthStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('stores accessToken (not idToken) on successful login', async () => {
    vi.spyOn(authProvider, 'signIn').mockResolvedValue({
      success: true,
      message: 'Signed in',
      statusCode: 200,
      data: {
        idToken: 'id-token-123',
        accessToken: 'access-token-456',
        refreshToken: 'refresh-token-789',
        expiresIn: 3600,
      },
    })

    const store = AuthStore()
    const ok = await store.login('owner@example.com', 'SecretPass123!')

    expect(ok).toBe(true)
    expect(store.accessToken).toBe('access-token-456')
    expect(store.refreshToken).toBe('refresh-token-789')
    expect(store.isAuthenticated).toBe(true)
    expect(store.email).toBe('owner@example.com')
  })

  it('sets readable error message on failed login', async () => {
    vi.spyOn(authProvider, 'signIn').mockResolvedValue({
      success: false,
      message: 'Incorrect username or password.',
      statusCode: 401,
      data: null,
    })

    const store = AuthStore()
    const ok = await store.login('owner@example.com', 'wrong')

    expect(ok).toBe(false)
    expect(store.isAuthenticated).toBe(false)
    expect(store.error).toBe('Incorrect username or password.')
  })

  it('clears all session fields on logout', async () => {
    const store = AuthStore()
    store.email = 'owner@example.com'
    store.accessToken = 'access-token-456'
    store.refreshToken = 'refresh-token-789'

    store.logout()

    expect(store.email).toBeNull()
    expect(store.accessToken).toBeNull()
    expect(store.refreshToken).toBeNull()
    expect(store.isAuthenticated).toBe(false)
  })
})
