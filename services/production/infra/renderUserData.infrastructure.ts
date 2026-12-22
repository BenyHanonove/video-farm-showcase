// Shared stage type
import type { Stage } from "@vf/shared";

const SAFE_ENV_VALUE_RE = /^[A-Za-z0-9:/._-]+$/;

function assertSafeEnvValue(name: string, value: string): string {
  if (!value || !SAFE_ENV_VALUE_RE.test(value)) {
    throw new Error(`Unsafe value for ${name} in render worker userData`);
  }
  return value;
}

export interface RenderUserDataInput {
  stage: Stage;
  region: string;
  queueUrl: string;
  bucket: string;
  jobTable: string;
  videoTable: string;
}

// Render the EC2 userData bash script writing /etc/vf-worker.env and starting vf-worker
export function buildUserData(input: RenderUserDataInput): string {
  const stage = assertSafeEnvValue("STAGE", input.stage);
  const region = assertSafeEnvValue("AWS_REGION", input.region);
  const queueUrl = assertSafeEnvValue("RENDER_QUEUE_URL", input.queueUrl);
  const bucket = assertSafeEnvValue("ASSETS_BUCKET", input.bucket);
  const jobTable = assertSafeEnvValue("RENDER_JOB_TABLE_NAME", input.jobTable);
  const videoTable = assertSafeEnvValue("VIDEO_TABLE_NAME", input.videoTable);

  return [
    "#!/bin/bash",
    "set -euo pipefail",
    "cat > /etc/vf-worker.env <<'EOF'",
    `STAGE=${stage}`,
    `AWS_REGION=${region}`,
    `RENDER_QUEUE_URL=${queueUrl}`,
    `ASSETS_BUCKET=${bucket}`,
    `RENDER_JOB_TABLE_NAME=${jobTable}`,
    `VIDEO_TABLE_NAME=${videoTable}`,
    "RENDER_MAX_SECONDS=5400",
    "VF_FONT_FILE=/opt/vf-worker/fonts/DejaVuSans.ttf",
    "EOF",
    "chown vfworker:vfworker /etc/vf-worker.env",
    "chmod 0640 /etc/vf-worker.env",
    "systemctl start vf-worker",
    "",
  ].join("\n");
}
