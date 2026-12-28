// Google Drive OAuth setup guide lines for the requested stage
export function buildLinkDriveGuide(stage: "dev" | "live"): string[] {
  return [
    `Google Drive OAuth setup (stage: ${stage}):`,
    "1. In Google Cloud Console create a project and enable the Google Drive API.",
    "2. Publish the OAuth consent screen (in testing mode the token expires after 7 days).",
    "3. Create an OAuth client of type Desktop app.",
    "4. Enter its client id and secret at the hidden prompts below, then open the printed link on this computer and consent.",
    `   The refresh token goes directly to Secrets Manager (vf/${stage}/drive/refresh-token) and is never printed.`,
  ];
}
