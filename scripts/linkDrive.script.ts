// INSTRUCTION-ONLY SCRIPT: prints manual Google Drive OAuth setup instructions; does not perform OAuth or write secrets.
// Usage: AWS_PROFILE=benjamin AWS_REGION=eu-west-1 npx tsx scripts/linkDrive.script.ts --stage dev
import { fileURLToPath } from "node:url";

// Shared structured logger
import { logger } from "@vf/shared";

// Print guided setup steps (never logs or stores client secrets in the repo)
async function main(): Promise<void> {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : "dev";
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage "${stage}". Expected "dev" or "live".`);
  }

  const lines = [
    `Google Drive OAuth setup (stage: ${stage}):`,
    "1. In Google Cloud Console, enable Google Drive API and set the OAuth consent screen to Production.",
    "2. Create an OAuth client with scope https://www.googleapis.com/auth/drive.file.",
    `3. Run: npx sst secret set GoogleOAuthClientId <id> --stage ${stage}`,
    `4. Run: npx sst secret set GoogleOAuthClientSecret <secret> --stage ${stage}`,
    "5. Complete consent in the browser and store the refresh token in Secrets Manager:",
    `   aws secretsmanager put-secret-value --profile benjamin --region eu-west-1 \\`,
    `     --secret-id vf/${stage}/drive/refresh-token --secret-string '<refresh-token>'`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("linkDrive.script")) {
  void (async () => {
    try {
      await main();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
