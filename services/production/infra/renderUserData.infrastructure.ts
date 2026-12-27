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

// cloud-init runs everything in per-boot on each start; user data itself runs on the first boot only
const PER_BOOT_DIR = "/var/lib/cloud/scripts/per-boot";
const PER_BOOT_SCRIPT = `${PER_BOOT_DIR}/vf-worker.sh`;
const DROP_IN_DIR = "/etc/systemd/system/vf-worker.service.d";

// A failed boot shuts the instance down after a short debugging window
// The window must stay short enough for failed cycles to reach the restart limit
const BOOT_HEADER = ["#!/bin/bash", "set -euo pipefail", "trap 'shutdown -h +5' ERR"];

// Fetch the latest worker, cap its runtime and start it
function buildPerBootScript(bucket: string, region: string): string[] {
  return [
    ...BOOT_HEADER,
    // Without its env file the worker cannot run; fail so the machine does not idle
    "test -s /etc/vf-worker.env",
    // Latest published worker; code changes need no new AMI
    `timeout 300 aws s3 cp s3://${bucket}/worker/main.mjs /opt/vf-worker/main.mjs --region ${region}`,
    // A hung worker must not keep the machine running
    `mkdir -p ${DROP_IN_DIR}`,
    `cat > ${DROP_IN_DIR}/max-runtime.conf <<'UNIT'`,
    "[Service]",
    "RuntimeMaxSec=8h",
    "UNIT",
    "systemctl daemon-reload",
    "systemctl start vf-worker",
  ];
}

// Render the EC2 userData bash script writing /etc/vf-worker.env and installing the per-boot worker start
export function buildUserData(input: RenderUserDataInput): string {
  const stage = assertSafeEnvValue("STAGE", input.stage);
  const region = assertSafeEnvValue("AWS_REGION", input.region);
  const queueUrl = assertSafeEnvValue("RENDER_QUEUE_URL", input.queueUrl);
  const bucket = assertSafeEnvValue("ASSETS_BUCKET", input.bucket);
  const jobTable = assertSafeEnvValue("RENDER_JOB_TABLE_NAME", input.jobTable);
  const videoTable = assertSafeEnvValue("VIDEO_TABLE_NAME", input.videoTable);

  return [
    ...BOOT_HEADER,
    // Installed first: a stop before the env file is written still leaves a script that shuts down
    `mkdir -p ${PER_BOOT_DIR}`,
    `cat > ${PER_BOOT_SCRIPT} <<'BOOT'`,
    ...buildPerBootScript(bucket, region),
    "BOOT",
    `chmod +x ${PER_BOOT_SCRIPT}`,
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
    // per-boot has already passed on the first boot, so run it here once
    PER_BOOT_SCRIPT,
    "",
  ].join("\n");
}
