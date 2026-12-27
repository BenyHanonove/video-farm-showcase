import { AxiosError } from 'axios'

// Extract a human-readable error message from an AxiosError or standard Error
export function extractErrorMessage(error: unknown, fallback = 'Unexpected server error'): string {
  if (error instanceof AxiosError) {
    const data = error.response?.data as { message?: string; error?: string } | undefined
    if (data?.message && typeof data.message === 'string') return data.message
    if (data?.error && typeof data.error === 'string') return data.error
    if (error.message) return error.message
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return fallback
}
