// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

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

  it("downloads the latest worker before starting it", () => {
    const script = buildUserData(base);
    const copy = script.indexOf(`aws s3 cp s3://${base.bucket}/worker/main.mjs /opt/vf-worker/main.mjs`);
    assert.ok(copy > 0, "missing worker download");
    assert.ok(copy < script.indexOf("systemctl start vf-worker"));
  });

  it("shuts a failed boot down after a short window", () => {
    const script = buildUserData(base);
    const trap = script.indexOf("trap 'shutdown -h +10' ERR");
    assert.ok(trap > 0, "missing failure trap");
    assert.ok(trap < script.indexOf("aws s3 cp"));
  });

  it("rejects shell metacharacters or spaces in any input", () => {
    for (const bad of ["bucket;id", "bucket$(whoami)", "bucket name"]) {
      assert.throws(() => buildUserData({ ...base, bucket: bad }), /unsafe/i);
    }
  });
});

describe("render AMI setup.sh", () => {
  const path = "scripts/buildRenderAmi/setup.sh";

  it("fits EC2 user data, pins checksums and shuts down only on success", () => {
    const script = readFileSync(path, "utf8");
    assert.ok(statSync(path).size < 16 * 1024);
    // -E so the ERR trap also fires inside fetch()
    assert.match(script, /^set -Eeuo pipefail$/m);
    assert.match(script, /trap .*FAILED.* ERR/);
    assert.match(script, /^NODE_SHA256=[0-9a-f]{64}$/m);
    assert.match(script, /^FFMPEG_SHA256=[0-9a-f]{64}$/m);
    assert.match(script, /^ExecStopPost=\+\/sbin\/shutdown -h now$/m);
    assert.match(script, /^StandardOutput=journal\+console$/m);
    assert.match(script, /ffprobe/);
    // The worker's TMPDIR is /var/tmp and the unit is otherwise read-only
    assert.match(script, /^ReadWritePaths=.*\/var\/tmp/m);
    assert.equal(script.trimEnd().split("\n").at(-1), "shutdown -h now");
    assert.doesNotMatch(script, /trap .*shutdown/);
  });
});

describe("render worker bundle", () => {
  it("boots under plain node (exits EX_CONFIG without env)", () => {
    execFileSync("npm", ["run", "build:render-worker"], { stdio: "ignore" });
    const res = spawnSync(process.execPath, ["dist/render-worker/main.mjs"], {
      env: { PATH: process.env.PATH },
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(res.status, 78, res.stderr.slice(-2000));
  });
});
