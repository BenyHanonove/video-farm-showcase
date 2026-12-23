// Owner steps to build the arm64 render AMI from setup.sh for the requested stage
export function buildRenderAmiGuide(stage: "dev" | "live"): string[] {
  return [
    `Render AMI (stage: ${stage}, AWS console, eu-west-1):`,
    "1. EC2 -> Launch instance: Amazon Linux 2023 arm64, type c7g.medium, default VPC, no key pair,",
    '   "User data" = contents of scripts/buildRenderAmi/setup.sh.',
    "2. Wait until the instance stops by itself. If it keeps running, setup failed: check the system log, then terminate it.",
    "3. Actions -> Image and templates -> Create image, name vf-render-1. When available, terminate the instance.",
    "4. Store the image id:",
    `   aws ssm put-parameter --region eu-west-1 --name /vf/${stage}/production/render-ami-id --type String --overwrite --value ami-XXXXXXXXXXXXXXXXX`,
  ];
}
