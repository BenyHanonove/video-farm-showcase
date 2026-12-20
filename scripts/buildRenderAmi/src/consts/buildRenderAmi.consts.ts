// Build manual arm64 EC2 render AMI build guide lines for the requested stage
export function buildRenderAmiGuide(stage: "dev" | "live"): string[] {
  return [
    `Render Worker AMI build guide (stage: ${stage}, arch: arm64, region: eu-west-1):`,
    "1. Launch an Amazon Linux 2023 arm64 EC2 instance (c7g.medium or t4g.small) with SSM Session Manager access.",
    "2. Install Node 24 and static FFmpeg (arm64).",
    "3. Bundle services/production/worker/worker.handler.ts and copy it to /opt/vf-worker/main.mjs.",
    "4. Add a systemd unit that runs `node /opt/vf-worker/main.mjs` on boot and calls `shutdown -h now` on exit.",
    "5. Create an AMI from the stopped instance and store its ID in SSM:",
    `   aws ssm put-parameter --profile benjamin --region eu-west-1 --type String --overwrite \\`,
    `     --name /vf/${stage}/production/render-ami-id --value ami-XXXXXXXXXXXXXXXXX`,
  ];
}
