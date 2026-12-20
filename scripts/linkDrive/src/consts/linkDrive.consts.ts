// Build manual Google Drive OAuth setup guide lines for the requested stage
export function buildLinkDriveGuide(stage: "dev" | "live"): string[] {
  return [
    `Google Drive OAuth setup (stage: ${stage}):`,
    "1. In Google Cloud Console, enable Google Drive API and set the OAuth consent screen to Production.",
    "2. Create an OAuth client with scope https://www.googleapis.com/auth/drive.file.",
    `3. Run: npx sst secret set GoogleOAuthClientId <id> --stage ${stage}`,
    `4. Run: npx sst secret set GoogleOAuthClientSecret <secret> --stage ${stage}`,
    "5. Complete consent in the browser and store the refresh token in Secrets Manager:",
    `   aws secretsmanager put-secret-value --profile benjamin --region eu-west-1 \\`,
    `     --secret-id vf/${stage}/drive/refresh-token --secret-string '<refresh-token>'`,
  ];
}
