import axios, { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios'
import { env } from '@env'

// Auth hooks configured at bootstrap to avoid circular imports with AuthStore
export interface IAuthHttpHooks {
  getAccessToken: () => string | null
  refreshAccessToken: () => Promise<string | null>
  onUnauthorized: () => void
}

interface IRetryableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean
}

let authHooks: IAuthHttpHooks | null = null
let activeRefreshPromise: Promise<string | null> | null = null

// Register auth hooks once during app initialization
export function configureAuthHttpHooks(hooks: IAuthHttpHooks): void {
  authHooks = hooks
}

// Single-flight token refresh shared across all requests
async function runSingleFlightRefresh(): Promise<string | null> {
  if (!authHooks) return null
  if (!activeRefreshPromise) {
    activeRefreshPromise = authHooks.refreshAccessToken().finally(() => {
      activeRefreshPromise = null
    })
  }
  return activeRefreshPromise
}

// Build an axios client with Cognito Access token auth and single-flight 401 retry
export function createApiClient(baseURL?: string): AxiosInstance {
  const client = axios.create({
    baseURL: baseURL ?? env.apiUrl,
    headers: {
      'Content-Type': 'application/json',
    },
    timeout: 30_000,
  })

  client.interceptors.request.use((config) => {
    const token = authHooks?.getAccessToken()
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  })

  client.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const originalConfig = error.config as IRetryableConfig | undefined
      if (error.response?.status !== 401 || !originalConfig || originalConfig._retried || !authHooks) {
        return Promise.reject(error)
      }

      originalConfig._retried = true
      const freshToken = await runSingleFlightRefresh()
      if (!freshToken) {
        authHooks.onUnauthorized()
        return Promise.reject(error)
      }

      originalConfig.headers.Authorization = `Bearer ${freshToken}`
      return client.request(originalConfig)
    },
  )

  return client
}

// Single axios client for the Video Farm HTTP API Gateway
export const apiClient = createApiClient()
