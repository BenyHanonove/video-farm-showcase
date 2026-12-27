// Service identifiers matching the four Video Farm API Gateways
export type ServiceName = 'channels' | 'pitches' | 'production' | 'insights'

// Resolve service base URL: use Vite dev proxy in development when direct URLs are configured
function resolveServiceBaseUrl(service: ServiceName, directUrl: string | undefined): string {
  if (import.meta.env.DEV) {
    return `/api/${service}`
  }
  return (directUrl ?? '').replace(/\/+$/, '')
}

// Application runtime environment configuration
export const env = {
  awsRegion: import.meta.env.VITE_AWS_REGION || 'eu-west-1',
  cognitoClientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '',
  stage: import.meta.env.VITE_STAGE || 'dev',
  apis: {
    channels: resolveServiceBaseUrl('channels', import.meta.env.VITE_CHANNELS_API_URL),
    pitches: resolveServiceBaseUrl('pitches', import.meta.env.VITE_PITCHES_API_URL),
    production: resolveServiceBaseUrl('production', import.meta.env.VITE_PRODUCTION_API_URL),
    insights: resolveServiceBaseUrl('insights', import.meta.env.VITE_INSIGHTS_API_URL),
  } satisfies Record<ServiceName, string>,
} as const
