// INSTRUCTION-ONLY SCRIPT: prints manual arm64 EC2 render AMI build instructions; does not launch EC2 or create an AMI.
// Usage: AWS_PROFILE=<profile> AWS_REGION=eu-west-1 npx tsx scripts/buildRenderAmi/index.ts --stage dev
import { fileURLToPath } from "node:url";

// Shared CLI helpers and internal guide builder
import { parseStageArg, runScriptMain } from "@vf/scripts/shared/index";
import { buildRenderAmiGuide } from "@vf/scripts/buildRenderAmi/src/consts/buildRenderAmi.consts";

async function main(): Promise<void> {
  const stage = parseStageArg();
  process.stdout.write(`${buildRenderAmiGuide(stage).join("\n")}\n`);
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("buildRenderAmi")) {
  runScriptMain(main);
}
