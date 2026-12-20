// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Cognito and SSM SDK commands for fake client verification
import {
  AdminDisableUserCommand,
  AdminUserGlobalSignOutCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { PutParameterCommand } from "@aws-sdk/client-ssm";

// Revocation plan builder and executor under test
import {
  buildRevocationPlan,
  executeRevocation,
  type RevocationStep,
} from "@vf/scripts/revokeOwner/index";

describe("core owner revocation plan and execution", () => {
  it("builds steps in order: disable-user, global-sign-out, clear-allowlist", async () => {
    const sentCognito: Array<AdminDisableUserCommand | AdminUserGlobalSignOutCommand> = [];
    const sentSsm: PutParameterCommand[] = [];

    const fakeCognito = {
      send: async (cmd: AdminDisableUserCommand | AdminUserGlobalSignOutCommand) => {
        sentCognito.push(cmd);
        return {};
      },
    };
    const fakeSsm = {
      send: async (cmd: PutParameterCommand) => {
        sentSsm.push(cmd);
        return {};
      },
    };

    const steps = buildRevocationPlan(
      {
        stage: "live",
        userPoolId: "eu-west-1_pool123",
        username: "owner@example.com",
      },
      {
        cognito: fakeCognito as never,
        ssm: fakeSsm as never,
      },
    );

    assert.deepEqual(
      steps.map((s) => s.name),
      ["disable-user", "global-sign-out", "clear-allowlist"],
    );

    const report = await executeRevocation(steps);
    assert.deepEqual(report.completed, [
      "disable-user",
      "global-sign-out",
      "clear-allowlist",
    ]);
    assert.equal(report.failed, undefined);

    assert.equal(sentCognito.length, 2);
    assert.ok(sentCognito[0] instanceof AdminDisableUserCommand);
    assert.equal(sentCognito[0].input.UserPoolId, "eu-west-1_pool123");
    assert.equal(sentCognito[0].input.Username, "owner@example.com");

    assert.ok(sentCognito[1] instanceof AdminUserGlobalSignOutCommand);
    assert.equal(sentCognito[1].input.UserPoolId, "eu-west-1_pool123");
    assert.equal(sentCognito[1].input.Username, "owner@example.com");

    assert.equal(sentSsm.length, 1);
    assert.ok(sentSsm[0] instanceof PutParameterCommand);
    assert.equal(sentSsm[0].input.Name, "/vf/live/auth/allowed-emails");
    assert.equal(sentSsm[0].input.Value, "unconfigured@example.com");
    assert.equal(sentSsm[0].input.Type, "String");
    assert.equal(sentSsm[0].input.Overwrite, true);
  });

  it("continues running remaining steps after a failure and reports both lists", async () => {
    const executed: string[] = [];
    const steps: RevocationStep[] = [
      {
        name: "disable-user",
        run: async () => {
          executed.push("disable-user");
          throw new Error("Cognito throttled");
        },
      },
      {
        name: "global-sign-out",
        run: async () => {
          executed.push("global-sign-out");
        },
      },
      {
        name: "clear-allowlist",
        run: async () => {
          executed.push("clear-allowlist");
        },
      },
    ];

    const report = await executeRevocation(steps);
    assert.deepEqual(executed, ["disable-user", "global-sign-out", "clear-allowlist"]);
    assert.equal(report.completed.length, 2);
    assert.deepEqual(report.completed, ["global-sign-out", "clear-allowlist"]);
    assert.ok(report.failed);
    assert.equal(report.failed.name, "disable-user");
    assert.match(report.failed.message, /Cognito throttled/);
  });
});
