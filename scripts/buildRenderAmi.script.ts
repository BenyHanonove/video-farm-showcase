// INSTRUCTION-ONLY SCRIPT: prints manual arm64 EC2 render AMI build instructions; does not launch EC2 or create an AMI.
// Usage: AWS_PROFILE=benjamin AWS_REGION=eu-west-1 npx tsx scripts/buildRenderAmi.script.ts --stage dev
import { fileURLToPath } from "node:url";

// Shared logger
import { logger } from "@vf/shared";

// Print the exact EC2 Image Builder / Packer recipe steps for building the render worker AMI
async function main(): Promise<void> {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : "dev";
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage "${stage}". Expected "dev" or "live".`);
  }

  const lines = [
    `Render Worker AMI build guide (stage: ${stage}, arch: arm64, region: eu-west-1):`,
    "1. Launch an Amazon Linux 2023 arm64 EC2 instance (c7g.medium or t4g.small) with SSM Session Manager access.",
    "2. Install Node 24 and static FFmpeg (arm64).",
    "3. Bundle services/production/worker/worker.handler.ts and copy it to /opt/vf-worker/main.mjs.",
    "4. Add a systemd unit that runs `node /opt/vf-worker/main.mjs` on boot and calls `shutdown -h now` on exit.",
    "5. Create an AMI from the stopped instance and store its ID in SSM:",
    `   aws ssm put-parameter --profile benjamin --region eu-west-1 --type String --overwrite \\`,
    `     --name /vf/${stage}/production/render-ami-id --value ami-XXXXXXXXXXXXXXXXX`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("buildRenderAmi.script")) {
  void (async () => {
    try {
      await main();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
