// INSTRUCTION-ONLY SCRIPT: prints manual Google Drive OAuth setup instructions; does not perform OAuth or write secrets.
// Usage: AWS_PROFILE=benjamin AWS_REGION=eu-west-1 npx tsx scripts/linkDrive/index.ts --stage dev
import { fileURLToPath } from "node:url";

// Shared CLI helpers and internal guide builder
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { buildLinkDriveGuide } from "@vf/scripts/linkDrive/src/consts/linkDrive.consts";

async function main(): Promise<void> {
  const stage = parseStageArg();
  process.stdout.write(`${buildLinkDriveGuide(stage).join("\n")}\n`);
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("linkDrive")) {
  runScriptMain(main);
}
