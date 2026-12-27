import { defineStore } from 'pinia'
import 'pinia-plugin-persistedstate'
import { computed, ref } from 'vue'
import { authProvider } from '@auth/providers/auth.provider'

// Cognito session store: sends Access token (token_use=access) required by backend RolesGuard
export const AuthStore = defineStore(
  'auth',
  () => {
    const email = ref<string | null>(null)
    const accessToken = ref<string | null>(null)
    const refreshToken = ref<string | null>(null)
    const expiresAt = ref<number | null>(null)
    const loading = ref(false)
    const error = ref<string | null>(null)

    const isAuthenticated = computed(() => Boolean(accessToken.value))

    const login = async (userEmail: string, password: string): Promise<boolean> => {
      loading.value = true
      error.value = null
      const result = await authProvider.signIn(userEmail.trim(), password)
      loading.value = false

      if (!result.success || !result.data) {
        error.value = result.message
        return false
      }

      email.value = userEmail.trim()
      accessToken.value = result.data.accessToken
      refreshToken.value = result.data.refreshToken ?? refreshToken.value
      expiresAt.value = Date.now() + result.data.expiresIn * 1000
      return true
    }

    const refreshSession = async (): Promise<string | null> => {
      if (!refreshToken.value) return null
      const result = await authProvider.refresh(refreshToken.value)
      if (!result.success || !result.data) {
        return null
      }
      accessToken.value = result.data.accessToken
      expiresAt.value = Date.now() + result.data.expiresIn * 1000
      return accessToken.value
    }

    const logout = () => {
      email.value = null
      accessToken.value = null
      refreshToken.value = null
      expiresAt.value = null
      error.value = null
    }

    return {
      email,
      accessToken,
      refreshToken,
      expiresAt,
      loading,
      error,
      isAuthenticated,
      login,
      refreshSession,
      logout,
    }
  },
  {
    persist: true,
  },
)
