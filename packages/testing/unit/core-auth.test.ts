// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS Cognito SDK commands for fake client dispatch
import {
  AdminGetUserCommand,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";

// MFA enrollment helper and live MFA check under test
import { buildOtpAuthUri } from "@vf/scripts/enrollMfa/index";
import {
  assertOwnerHasMfa,
  ownerHasTotp,
} from "@vf/testing/pipeline/mfaCheck.script";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

describe("core auth MFA enrollment and verification", () => {
  it("buildOtpAuthUri URL-encodes issuer, email, and secret", () => {
    const uri = buildOtpAuthUri({
      secret: "ABC",
      email: "a+b@x.com",
      issuer: "Video Farm",
    });
    assert.equal(
      uri,
      "otpauth://totp/Video%20Farm:a%2Bb%40x.com?secret=ABC&issuer=Video%20Farm",
    );
  });

  it("ownerHasTotp returns true only when SOFTWARE_TOKEN_MFA is enabled", () => {
    const cases: Array<{
      name: string;
      user: { UserMFASettingList?: string[]; PreferredMfaSetting?: string };
      expected: boolean;
    }> = [
      {
        name: "SOFTWARE_TOKEN_MFA present",
        user: { UserMFASettingList: ["SOFTWARE_TOKEN_MFA"], PreferredMfaSetting: "SOFTWARE_TOKEN_MFA" },
        expected: true,
      },
      {
        name: "SOFTWARE_TOKEN_MFA alongside SMS_MFA",
        user: { UserMFASettingList: ["SMS_MFA", "SOFTWARE_TOKEN_MFA"] },
        expected: true,
      },
      {
        name: "empty list",
        user: { UserMFASettingList: [] },
        expected: false,
      },
      {
        name: "undefined list",
        user: {},
        expected: false,
      },
      {
        name: "SMS_MFA only",
        user: { UserMFASettingList: ["SMS_MFA"], PreferredMfaSetting: "SMS_MFA" },
        expected: false,
      },
    ];

    for (const c of cases) {
      assert.equal(ownerHasTotp(c.user), c.expected, c.name);
    }
  });

  it("assertOwnerHasMfa rejects naming count of users without TOTP", async () => {
    const fakeClient = {
      send: async (cmd: ListUsersCommand | AdminGetUserCommand) => {
        if (cmd instanceof ListUsersCommand) {
          return {
            Users: [{ Username: "owner@example.com" }, { Username: "unprotected@example.com" }],
          };
        }
        if (cmd instanceof AdminGetUserCommand) {
          if (cmd.input.Username === "owner@example.com") {
            return { UserMFASettingList: ["SOFTWARE_TOKEN_MFA"], PreferredMfaSetting: "SOFTWARE_TOKEN_MFA" };
          }
          return { UserMFASettingList: [] };
        }
        throw new Error("Unexpected command");
      },
    };

    await assert.rejects(
      () => assertOwnerHasMfa(fakeClient as never, "eu-west-1_pool123"),
      /1/,
    );
  });

  it("assertOwnerHasMfa resolves when all users have SOFTWARE_TOKEN_MFA", async () => {
    const fakeClient = {
      send: async (cmd: ListUsersCommand | AdminGetUserCommand) => {
        if (cmd instanceof ListUsersCommand) {
          return { Users: [{ Username: "owner@example.com" }] };
        }
        if (cmd instanceof AdminGetUserCommand) {
          return { UserMFASettingList: ["SOFTWARE_TOKEN_MFA"], PreferredMfaSetting: "SOFTWARE_TOKEN_MFA" };
        }
        throw new Error("Unexpected command");
      },
    };

    await assertOwnerHasMfa(fakeClient as never, "eu-west-1_pool123");
  });

  it("assertOwnerHasMfa rejects when the pool has zero users", async () => {
    const fakeClient = {
      send: async (cmd: ListUsersCommand) => {
        if (cmd instanceof ListUsersCommand) {
          return { Users: [] };
        }
        throw new Error("Unexpected command");
      },
    };

    await assert.rejects(
      () => assertOwnerHasMfa(fakeClient as never, "eu-west-1_empty"),
      /No users/,
    );
  });

  it("auth.infrastructure.ts sets admin_only account recovery and vf:stage tags", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/core/infra/auth.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /admin_only/);
    assert.match(src, /vf:stage/);
  });

  it("smokeLive.script.ts checks live owner MFA via /vf/live/cognito/user-pool-id", () => {
    const src = readFileSync(
      join(REPO_ROOT, "packages/testing/pipeline/smokeLive.script.ts"),
      "utf8",
    );
    assert.match(src, /\/vf\/live\/cognito\/user-pool-id/);
    assert.match(src, /assertOwnerHasMfa/);
  });
});
