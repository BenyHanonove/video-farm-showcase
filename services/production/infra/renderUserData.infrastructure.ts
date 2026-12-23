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

// Render the EC2 userData bash script writing /etc/vf-worker.env, fetching the worker and starting it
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
    // A failed boot terminates the instance after a short debugging window
    "trap 'shutdown -h +10' ERR",
    "cat > /etc/vf-worker.env <<'EOF'",
    `STAGE=${stage}`,
    `AWS_REGION=${region}`,
    `RENDER_QUEUE_URL=${queueUrl}`,
    `ASSETS_BUCKET=${bucket}`,
    `RENDER_JOB_TABLE_NAME=${jobTable}`,
    `VIDEO_TABLE_NAME=${videoTable}`,
    "RENDER_MAX_SECONDS=5400",
    // /tmp is held in RAM on this AMI; segments and clips need the disk
    "TMPDIR=/var/tmp",
    "VF_FONT_FILE=/opt/vf-worker/fonts/DejaVuSans.ttf",
    "EOF",
    "chown vfworker:vfworker /etc/vf-worker.env",
    "chmod 0640 /etc/vf-worker.env",
    // Latest published worker; code changes need no new AMI
    `aws s3 cp s3://${bucket}/worker/main.mjs /opt/vf-worker/main.mjs --region ${region}`,
    "systemctl start vf-worker",
    "",
  ].join("\n");
}
