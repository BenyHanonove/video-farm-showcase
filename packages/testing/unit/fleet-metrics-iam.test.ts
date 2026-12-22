import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { buildPermissionsBoundary } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

describe("fleet scaler metric read permission", () => {
  it("is allowed by the runtime permissions boundary", () => {
    const actions = JSON.stringify(buildPermissionsBoundary("111122223333", "eu-west-1"));
    assert.ok(actions.includes("cloudwatch:GetMetricStatistics"));
  });

  // cloudwatch:namespace is only set on PutMetricData, so conditioning the read on it always denies
  it("is not conditioned on cloudwatch:namespace", () => {
    const src = readFileSync(join(process.cwd(), "services/production/sst.config.ts"), "utf8");
    assert.match(src, /actions: \["cloudwatch:GetMetricStatistics"\],\s*resources: \["\*"\],\s*\},/);
  });
});
