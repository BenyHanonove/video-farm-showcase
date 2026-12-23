// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// AWS client types for the fakes
import type { CognitoIdentityProviderClient, UserType } from "@aws-sdk/client-cognito-identity-provider";
import type { SSMClient } from "@aws-sdk/client-ssm";

// Apply step, log masking, and the config builder under test
import { maskSecrets } from "@vf/scripts/syncLiveConfig/index";
import { applyLiveConfig } from "@vf/scripts/syncLiveConfig/src/applyConfig.utils";
import { buildLiveConfig } from "@vf/scripts/syncLiveConfig/src/liveEnv.utils";

const ENV: ReadonlyMap<string, string> = new Map(
  Object.entries({
    VF_EMAIL: "owner@vf.test",
    VF_PASSWORD: "Abcdefgh1234",
    OPENROUTER_API_KEY: "test-key",
    ALERT_EMAIL: "alerts@vf.test",
    CHAT_MODEL: "vendor/chat",
    IMAGE_MODEL: "vendor/image",
    SPEECH_MODEL: "vendor/speech",
    TTS_VOICE: "v1",
  }),
);

const ALLOWLIST = "/vf/live/auth/allowed-emails";

interface SentInput {
  Name?: string;
  Type?: string;
  Value?: string;
  Overwrite?: boolean;
  Limit?: number;
  UserPoolId?: string;
}

interface Sent {
  command: string;
  input: SentInput;
}

// Existing Cognito user with the given email attribute
function user(Enabled: boolean, email = "owner@vf.test"): UserType {
  return { Enabled, Attributes: [{ Name: "email", Value: email }] };
}

interface FakeOptions {
  users?: UserType[];
  poolId?: string;
  failOn?: string;
}

// Fake SSM and Cognito clients that record every command in one ordered list
function fakeDeps(options: FakeOptions = {}) {
  const sent: Sent[] = [];
  const lines: string[] = [];
  const send = async (cmd: { input: SentInput }) => {
    const command = cmd.constructor.name;
    sent.push({ command, input: cmd.input });
    if (command === options.failOn) {
      const failure = new Error("rejected value Abcdefgh1234 test-key");
      failure.name = "AccessDeniedException";
      throw failure;
    }
    if (command === "GetParameterCommand") {
      return { Parameter: { Value: options.poolId ?? "eu-west-1_pool" } };
    }
    if (command === "ListUsersCommand") return { Users: options.users ?? [] };
    return {};
  };
  const deps = {
    ssm: { send: send as SSMClient["send"] },
    cognito: { send } as object as CognitoIdentityProviderClient,
    log: (line: string) => {
      lines.push(line);
    },
  };
  const commands = () => sent.map((s) => s.command);
  const put = (name: string) =>
    sent.find((s) => s.command === "PutParameterCommand" && s.input.Name === name)?.input;
  return { deps, sent, lines, commands, put };
}

describe("applyLiveConfig", () => {
  it("empty pool creates the user and writes the allowlist", async () => {
    const fake = fakeDeps();
    await applyLiveConfig(fake.deps, buildLiveConfig(ENV));

    assert.equal(fake.sent[0]?.input.Name, "/vf/live/cognito/user-pool-id");
    assert.deepEqual(fake.sent[1]?.input, {
      Name: "/vf/live/openrouter/api-key",
      Type: "SecureString",
      Value: "test-key",
      Overwrite: true,
    });
    assert.equal(fake.sent.filter((s) => s.input.Name?.startsWith("/vf/live/defaults/")).length, 11);
    assert.deepEqual(fake.commands().slice(13), [
      "ListUsersCommand",
      "AdminCreateUserCommand",
      "AdminSetUserPasswordCommand",
      "AdminAddUserToGroupCommand",
      "PutParameterCommand",
    ]);
    assert.equal(fake.sent[13]?.input.Limit, 2);
    assert.deepEqual(fake.put(ALLOWLIST), {
      Name: ALLOWLIST,
      Type: "String",
      Value: "owner@vf.test",
      Overwrite: true,
    });
  });

  it("existing enabled user: no AdminCreateUser and no AdminSetUserPassword", async () => {
    const fake = fakeDeps({ users: [user(true)] });
    await applyLiveConfig(fake.deps, buildLiveConfig(ENV));

    assert.ok(!fake.commands().includes("AdminCreateUserCommand"));
    assert.ok(!fake.commands().includes("AdminSetUserPasswordCommand"));
    assert.equal(fake.put(ALLOWLIST)?.Value, "owner@vf.test");
  });

  it("disabled user: allowlist not written", async () => {
    const fake = fakeDeps({ users: [user(false)] });
    await applyLiveConfig(fake.deps, buildLiveConfig(ENV));

    assert.equal(fake.put(ALLOWLIST), undefined);
    assert.ok(!fake.commands().includes("AdminCreateUserCommand"));
  });

  it("existing user with another email: fails without writing the allowlist or printing addresses", async () => {
    const fake = fakeDeps({ users: [user(true, "someone@vf.test")] });
    await assert.rejects(applyLiveConfig(fake.deps, buildLiveConfig(ENV)), (e: Error) => {
      assert.equal(e.message, "VF_EMAIL does not match the existing admin user.");
      return true;
    });
    assert.equal(fake.put(ALLOWLIST), undefined);
    assert.ok(!fake.commands().includes("AdminCreateUserCommand"));
    assert.doesNotMatch(fake.lines.join("\n"), /@vf\.test/);
  });

  it("existing user email matches regardless of case", async () => {
    const fake = fakeDeps({ users: [user(true, "Owner@VF.test")] });
    await applyLiveConfig(fake.deps, buildLiveConfig(ENV));
    assert.equal(fake.put(ALLOWLIST)?.Value, "owner@vf.test");
  });

  it("disabled user with another email: no failure and no allowlist", async () => {
    const fake = fakeDeps({ users: [user(false, "someone@vf.test")] });
    await applyLiveConfig(fake.deps, buildLiveConfig(ENV));
    assert.equal(fake.put(ALLOWLIST), undefined);
  });

  it("no log line contains the password or the key", async () => {
    for (const users of [[], [user(true)], [user(false)]]) {
      const fake = fakeDeps({ users });
      await applyLiveConfig(fake.deps, buildLiveConfig(ENV));
      assert.ok(fake.lines.length > 0);
      for (const line of fake.lines) {
        assert.doesNotMatch(line, /Abcdefgh1234|test-key|owner@vf\.test/);
      }
    }
  });

  it("stops before any write when the user pool id is missing", async () => {
    const fake = fakeDeps({ poolId: " " });
    await assert.rejects(applyLiveConfig(fake.deps, buildLiveConfig(ENV)), /user-pool-id/);
    assert.deepEqual(fake.commands(), ["GetParameterCommand"]);
  });

  it("reports AWS failures by error name only", async () => {
    for (const failOn of [
      "GetParameterCommand",
      "PutParameterCommand",
      "ListUsersCommand",
      "AdminSetUserPasswordCommand",
    ]) {
      const fake = fakeDeps({ failOn });
      await assert.rejects(applyLiveConfig(fake.deps, buildLiveConfig(ENV)), (e: Error) => {
        assert.match(e.message, /failed: AccessDeniedException\.$/);
        assert.doesNotMatch(e.message, /Abcdefgh1234|test-key/);
        return true;
      });
    }
  });
});

describe("maskSecrets", () => {
  // Run the masker and collect its output
  function masked(env: ReadonlyMap<string, string>): string[] {
    const lines: string[] = [];
    maskSecrets(env, (line) => {
      lines.push(line);
    });
    return lines;
  }

  it("masks the password, key, and email", () => {
    assert.deepEqual(masked(ENV), [
      "::add-mask::Abcdefgh1234",
      "::add-mask::test-key",
      "::add-mask::owner@vf.test",
    ]);
  });

  it("escapes % for the runner and skips absent values", () => {
    assert.deepEqual(masked(new Map([["VF_PASSWORD", "Ab%25cd"]])), ["::add-mask::Ab%2525cd"]);
  });
});
