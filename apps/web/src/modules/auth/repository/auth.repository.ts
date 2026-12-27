import { env } from '@env'
import type { IAuthTokens, ICognitoAuthResult } from '@auth/types/IAuth.types'

// Direct AWS Cognito Public Client (USER_PASSWORD_AUTH + REFRESH_TOKEN_AUTH) repository
class AuthRepository {
  private get endpoint(): string {
    return `https://cognito-idp.${env.awsRegion}.amazonaws.com/`
  }

  private async initiateAuth(
    authFlow: 'USER_PASSWORD_AUTH' | 'REFRESH_TOKEN_AUTH',
    authParameters: Record<string, string>,
  ): Promise<IAuthTokens> {
    if (!env.cognitoClientId) {
      throw new Error('VITE_COGNITO_CLIENT_ID is not configured')
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      body: JSON.stringify({
        AuthFlow: authFlow,
        ClientId: env.cognitoClientId,
        AuthParameters: authParameters,
      }),
    })

    const body = (await response.json()) as ICognitoAuthResult
    if (!response.ok) {
      throw new Error(body.message || body.__type || `Authentication failed (${response.status})`)
    }

    if (body.ChallengeName) {
      throw new Error(`Cognito challenge required: ${body.ChallengeName}`)
    }

    const result = body.AuthenticationResult
    if (!result?.IdToken || !result?.AccessToken) {
      throw new Error('Cognito did not return valid authentication tokens')
    }

    return {
      idToken: result.IdToken,
      accessToken: result.AccessToken,
      refreshToken: result.RefreshToken,
      expiresIn: result.ExpiresIn ?? 3600,
    }
  }

  async signIn(email: string, password: string): Promise<IAuthTokens> {
    return this.initiateAuth('USER_PASSWORD_AUTH', {
      USERNAME: email,
      PASSWORD: password,
    })
  }

  async refresh(refreshToken: string): Promise<IAuthTokens> {
    return this.initiateAuth('REFRESH_TOKEN_AUTH', {
      REFRESH_TOKEN: refreshToken,
    })
  }
}

export const authRepository = new AuthRepository()
export default authRepository
