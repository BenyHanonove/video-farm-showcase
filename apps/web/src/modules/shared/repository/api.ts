import axios, { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios'
import { env, type ServiceName } from '@env'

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

// Single-flight token refresh shared across all four service clients
async function runSingleFlightRefresh(): Promise<string | null> {
  if (!authHooks) return null
  if (!activeRefreshPromise) {
    activeRefreshPromise = authHooks.refreshAccessToken().finally(() => {
      activeRefreshPromise = null
    })
  }
  return activeRefreshPromise
}

// Build a service-scoped axios client with Cognito Access token auth and single-flight 401 retry
export function createServiceClient(service: ServiceName, baseURL?: string): AxiosInstance {
  const client = axios.create({
    baseURL: baseURL ?? env.apis[service],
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

// Dedicated axios clients for each of the four Video Farm API Gateways
export const channelsApi = createServiceClient('channels')
export const pitchesApi = createServiceClient('pitches')
export const productionApi = createServiceClient('production')
export const insightsApi = createServiceClient('insights')
