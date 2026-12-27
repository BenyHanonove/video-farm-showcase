import { describe, expect, it, vi } from 'vitest'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { configureAuthHttpHooks, createServiceClient } from '@shared/repository/api'

describe('createServiceClient single-flight 401 refresh', () => {
  it('triggers refreshAccessToken once across concurrent 401 requests and retries with fresh token', async () => {
    let currentToken = 'expired-token'
    const refreshAccessToken = vi.fn(async () => {
      currentToken = 'fresh-token'
      return currentToken
    })
    const onUnauthorized = vi.fn()

    configureAuthHttpHooks({
      getAccessToken: () => currentToken,
      refreshAccessToken,
      onUnauthorized,
    })

    const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      const authHeader = String(config.headers.Authorization ?? '')
      if (authHeader === 'Bearer expired-token') {
        const err = Object.assign(new Error('Unauthorized'), {
          isAxiosError: true,
          config,
          response: { status: 401, data: { message: 'Expired', data: null } },
        })
        throw err
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { message: 'OK', data: { ok: true } },
      }
    }

    const client = createServiceClient('channels', 'http://test.local')
    client.defaults.adapter = adapter

    const results = await Promise.all([
      client.get('/channels'),
      client.get('/models'),
      client.get('/me/models'),
    ])

    expect(refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).not.toHaveBeenCalled()
    expect(results.every((r) => r.status === 200)).toBe(true)
  })
})
