export interface IAuthTokens {
  idToken: string
  accessToken: string
  refreshToken?: string
  expiresIn: number
}

export interface ILoginRequest {
  email: string
  password: string
}

export interface ICognitoAuthResult {
  AuthenticationResult?: {
    IdToken?: string
    AccessToken?: string
    RefreshToken?: string
    ExpiresIn?: number
  }
  ChallengeName?: string
  message?: string
  __type?: string
}
