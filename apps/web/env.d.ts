/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AWS_REGION: string
  readonly VITE_COGNITO_CLIENT_ID: string
  readonly VITE_CHANNELS_API_URL: string
  readonly VITE_PITCHES_API_URL: string
  readonly VITE_PRODUCTION_API_URL: string
  readonly VITE_INSIGHTS_API_URL: string
  readonly VITE_STAGE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
