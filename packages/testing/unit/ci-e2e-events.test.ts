import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDeployStatements } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

const SID = "ScopedDevE2ePutEvents";

describe("e2e duplicate-event permission", () => {
  it("lets the dev role publish only pitch events to the dev bus", () => {
    const stmt = buildDeployStatements("111122223333", "eu-west-1", "dev").find((s) => s.Sid === SID);
    assert.deepEqual(stmt?.Action, ["events:PutEvents"]);
    assert.equal(stmt?.Resource, "arn:aws:events:eu-west-1:111122223333:event-bus/vf-dev-events");
    assert.deepEqual(stmt?.Condition, { StringEquals: { "events:source": "vf.pitches" } });
  });

  it("is not granted to the live role", () => {
    const stmts = buildDeployStatements("111122223333", "eu-west-1", "live");
    assert.equal(stmts.some((s) => s.Sid === SID), false);
  });
});
