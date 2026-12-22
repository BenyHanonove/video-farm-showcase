// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pure userData builder under test
import { buildUserData } from "@vf/production/infra/renderUserData.infrastructure";

describe("render worker userData (H6 T6)", () => {
  const base = {
    stage: "dev" as const,
    region: "eu-west-1",
    queueUrl: "https://sqs.eu-west-1.amazonaws.com/123456789012/vf-dev-render",
    bucket: "vf-dev-assets-123456789012",
    jobTable: "VF-Dev-RenderJob",
    videoTable: "VF-Dev-Video",
  };

  it("writes all required env keys with restrictive permissions and starts vf-worker", () => {
    const script = buildUserData(base);
    assert.ok(script.startsWith("#!/bin/bash"));
    assert.match(script, /chmod 0640 \/etc\/vf-worker\.env/);
    for (const key of [
      "STAGE=dev",
      "AWS_REGION=eu-west-1",
      `RENDER_QUEUE_URL=${base.queueUrl}`,
      `ASSETS_BUCKET=${base.bucket}`,
      "RENDER_JOB_TABLE_NAME=VF-Dev-RenderJob",
      "VIDEO_TABLE_NAME=VF-Dev-Video",
      "RENDER_MAX_SECONDS=5400",
      "VF_FONT_FILE=/opt/vf-worker/fonts/DejaVuSans.ttf",
      "systemctl start vf-worker",
    ]) {
      assert.ok(script.includes(key), `missing ${key}`);
    }
  });

  it("rejects shell metacharacters or spaces in any input", () => {
    for (const bad of ["bucket;id", "bucket$(whoami)", "bucket name"]) {
      assert.throws(() => buildUserData({ ...base, bucket: bad }), /unsafe/i);
    }
  });
});
