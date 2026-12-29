export type IDriveKeyFile = { clientId: string; clientSecret: string } | { problem: string }

const NOT_A_KEY_FILE = 'This is not a Google client key file.'

// Read the JSON Google offers for download when a client is created; it never leaves the browser as a file
export function parseDriveKeyFile(text: string): IDriveKeyFile {
  let file: { web?: { client_id?: unknown; client_secret?: unknown }; installed?: object }
  try {
    file = JSON.parse(text) ?? {}
  } catch {
    return { problem: NOT_A_KEY_FILE }
  }
  if (file.installed) return { problem: 'This is a Desktop client. Create one of type Web application.' }
  const { client_id: clientId, client_secret: clientSecret } = file.web ?? {}
  if (typeof clientId !== 'string' || typeof clientSecret !== 'string') return { problem: NOT_A_KEY_FILE }
  return { clientId, clientSecret }
}
