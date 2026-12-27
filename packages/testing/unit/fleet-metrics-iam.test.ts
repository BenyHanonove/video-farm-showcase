import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPermissionsBoundary } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

describe("fleet scaler metric read permission", () => {
  it("is allowed by the runtime permissions boundary", () => {
    const actions = JSON.stringify(buildPermissionsBoundary("111122223333", "eu-west-1"));
    assert.ok(actions.includes("cloudwatch:GetMetricStatistics"));
  });
});
