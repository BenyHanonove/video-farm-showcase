// Resolve API base URL: use Vite dev proxy in development when direct URL is configured
function resolveApiBaseUrl(directUrl: string | undefined): string {
  if (import.meta.env.DEV) {
    return '/api'
  }
  return (directUrl ?? '').replace(/\/+$/, '')
}

// Application runtime environment configuration
export const env = {
  awsRegion: import.meta.env.VITE_AWS_REGION || 'eu-west-1',
  cognitoClientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '',
  stage: import.meta.env.VITE_STAGE || 'dev',
  apiUrl: resolveApiBaseUrl(import.meta.env.VITE_API_URL),
} as const
