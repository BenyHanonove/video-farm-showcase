// Build manual Google Drive OAuth setup guide lines for the requested stage
export function buildLinkDriveGuide(stage: "dev" | "live"): string[] {
  return [
    `Google Drive OAuth setup (stage: ${stage}):`,
    "1. In Google Cloud Console, enable Google Drive API and set the OAuth consent screen to Production.",
    "2. Create an OAuth client with scope https://www.googleapis.com/auth/drive.file.",
    `3. Store Google OAuth client credentials for stage ${stage} per the owner runbook.`,
    "4. Complete consent in the browser and paste the refresh token at the hidden prompt below.",
    `   The token is written directly to Secrets Manager (vf/${stage}/drive/refresh-token) without touching shell history.`,
  ];
}
