import { StatusCodes } from 'http-status-codes'
import authRepository from '@auth/repository/auth.repository'
import type { IAuthTokens } from '@auth/types/IAuth.types'
import type { IProviderResult } from '@shared/providers/base.provider'
import { extractErrorMessage } from '@shared/utils/extractErrorMessage.util'

class AuthProvider {
  async signIn(email: string, password: string): Promise<IProviderResult<IAuthTokens>> {
    try {
      const tokens = await authRepository.signIn(email, password)
      return { success: true, message: 'Signed in', data: tokens, statusCode: StatusCodes.OK }
    } catch (error: unknown) {
      return {
        success: false,
        message: extractErrorMessage(error, 'Sign in failed'),
        data: null,
        statusCode: StatusCodes.UNAUTHORIZED,
      }
    }
  }

  async refresh(refreshToken: string): Promise<IProviderResult<IAuthTokens>> {
    try {
      const tokens = await authRepository.refresh(refreshToken)
      return { success: true, message: 'Session refreshed', data: tokens, statusCode: StatusCodes.OK }
    } catch (error: unknown) {
      return {
        success: false,
        message: extractErrorMessage(error, 'Session refresh failed'),
        data: null,
        statusCode: StatusCodes.UNAUTHORIZED,
      }
    }
  }
}

export const authProvider = new AuthProvider()
