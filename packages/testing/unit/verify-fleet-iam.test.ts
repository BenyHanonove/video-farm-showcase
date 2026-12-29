// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Pure IAM simulation case builder under test
import { buildSimulationRequests } from "@vf/scripts/verifyFleetIam/index";

describe("verifyFleetIam simulation requests (H6 T7)", () => {
  const roleArns = {
    worker: "arn:aws:iam::123456789012:role/vf-dev-render-worker-role",
    machine: "arn:aws:iam::123456789012:role/vf-dev-render-RenderMachineRole-abc",
  };

  it("builds all expected allowed and implicitDeny checks scoped to vf-dev-* roles", () => {
    const cases = buildSimulationRequests("dev", "123456789012", "eu-west-1", roleArns);
    assert.ok(cases.length >= 9);
    for (const c of cases) {
      assert.match(c.role, /:role\/vf-dev-/);
    }

    const expectFor = (labelPart: string) => {
      const found = cases.find((c) => c.label.includes(labelPart));
      assert.ok(found, `missing case matching ${labelPart}`);
      return found.expect;
    };

    assert.equal(expectFor("state machine ARN"), "allowed");
    assert.equal(expectFor("on *"), "allowed");
    assert.equal(expectFor("videos-render"), "allowed");
    assert.equal(expectFor("videos bucket final.mp4 denied"), "implicitDeny");
    assert.equal(expectFor("render bucket denied"), "implicitDeny");
    assert.equal(expectFor("dynamodb:PutItem"), "implicitDeny");
    assert.equal(expectFor("c7g.xlarge"), "allowed");
    assert.equal(expectFor("m5.24xlarge"), "implicitDeny");
    assert.equal(expectFor("TerminateInstances wrong stage"), "implicitDeny");
  });

  it("checks that the machine role starts only this stage's render machine", () => {
    for (const [stage, other] of [["dev", "live"], ["live", "dev"]] as const) {
      const starts = buildSimulationRequests(stage, "123456789012", "eu-west-1", roleArns)
        .filter((c) => c.actions.includes("ec2:StartInstances"));
      assert.deepEqual(
        starts.map((c) => ({
          role: c.role,
          expect: c.expect,
          stage: c.contextEntries?.find((e) => e.ContextKeyName === "ec2:ResourceTag/vf:stage")?.ContextKeyValues,
          tagRole: c.contextEntries?.find((e) => e.ContextKeyName === "ec2:ResourceTag/vf:role")?.ContextKeyValues,
        })),
        [
          { role: roleArns.machine, expect: "allowed", stage: [stage], tagRole: ["render-worker"] },
          { role: roleArns.machine, expect: "implicitDeny", stage: [other], tagRole: ["render-worker"] },
        ],
      );
    }
  });

  it("rejects invalid stage strings", () => {
    assert.throws(
      () =>
        buildSimulationRequests(
          "staging" as "dev",
          "123456789012",
          "eu-west-1",
          roleArns,
        ),
      /Invalid stage/i,
    );
  });
});
