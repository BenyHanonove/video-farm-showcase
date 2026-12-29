import { defineStore } from 'pinia'
import { StatusCodes } from 'http-status-codes'
import { ref } from 'vue'
import { settingsProvider } from '@settings/providers/settings.provider'
import type { IAuthorizeDriveRequest, IDriveStatus } from '@settings/types/ISettings.types'
import { clearDriveReturn, readDriveReturn } from '@settings/utils/driveReturn.util'

const GOOGLE_CONSENT_PREFIX = 'https://accounts.google.com/'

// Google Drive link of the signed-in user; the client secret is never kept here
export const DriveStore = defineStore('drive', () => {
  const status = ref<IDriveStatus | null>(null)
  const busy = ref(false)
  const error = ref<string | null>(null)

  // A running or finished change is newer than this answer, so it wins
  const fetchStatus = async () => {
    if (busy.value) return
    const before = status.value
    const res = await settingsProvider.getDriveStatus()
    if (busy.value || status.value !== before) return
    if (res.success && res.data) status.value = res.data
    // The reason a link failed says more than a failed status call
    else error.value ??= res.message
  }

  // Returns Google's consent page, or null after an error
  const authorize = async (payload: IAuthorizeDriveRequest): Promise<string | null> => {
    busy.value = true
    error.value = null
    const res = await settingsProvider.authorizeDrive(payload)
    busy.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return null
    }
    if (!res.data.consentUrl.startsWith(GOOGLE_CONSENT_PREFIX)) {
      error.value = 'The server sent an unexpected Google address'
      return null
    }
    return res.data.consentUrl
  }

  // Finish a link when Google just sent the user back
  const finishReturn = async (): Promise<'none' | 'connected' | 'failed'> => {
    const answer = readDriveReturn()
    if (!answer || busy.value) return 'none'
    error.value = null
    if ('refused' in answer) {
      clearDriveReturn()
      error.value = 'Google Drive was not connected: Google did not grant access.'
      return 'failed'
    }
    busy.value = true
    const res = await settingsProvider.completeDrive(answer)
    busy.value = false
    // Without a valid login the API never saw the code, so it is still good after signing in
    if (res.statusCode !== StatusCodes.UNAUTHORIZED) clearDriveReturn()
    if (!res.success || !res.data) {
      error.value = res.message
      return 'failed'
    }
    status.value = { ...res.data, hasClientId: true }
    return 'connected'
  }

  const disconnect = async (): Promise<boolean> => {
    busy.value = true
    error.value = null
    const res = await settingsProvider.disconnectDrive()
    busy.value = false
    if (!res.success) {
      error.value = res.message
      return false
    }
    status.value = { connected: false, hasClientId: false }
    return true
  }

  return { status, busy, error, fetchStatus, authorize, finishReturn, disconnect }
})
