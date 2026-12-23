// Node built-in test runner and assertions
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SSM command type for inspecting sent input
import type { PutParameterCommand } from "@aws-sdk/client-ssm";

// Shared contracts
import { DomainException, EnvKey, ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";

// Provider and runtime helpers under test
import { getOpenRouterKeyInfo, type FetchLike } from "@vf/providers";
import { resolveProviderKey, userOpenRouterKeyParam, type DynamoWriteClient } from "@vf/runtime";

// User key modules under test
import { deleteKeyCommand } from "@vf/channels/application/commands/user/user.deleteKey";
import { saveKeyCommand } from "@vf/channels/application/commands/user/user.saveKey";
import { keyStatusQuery } from "@vf/channels/application/queries/user/user.keyStatus";
import { getUserKeyStatus, deleteUserKey, saveUserKey } from "@vf/channels/infrastructure/key/key.ops";
import { setHasOpenRouterKey } from "@vf/channels/infrastructure/user/write.repository";

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };
const KEY = "unit-test-private-value";
const USER_PARAM = "/vf-secrets/dev/users/owner-a/openrouter-key";
const STAGE_PARAM = "/vf/dev/openrouter/api-key";

const jsonFetch = (body: JsonObject, status = 200): FetchLike => async () =>
  new Response(JSON.stringify(body), { status });

// Capture everything written to stdout and stderr during a test
let output = "";
const realOut = process.stdout.write.bind(process.stdout);
const realErr = process.stderr.write.bind(process.stderr);
function captureLogs() {
  output = "";
  const capture = (real: typeof realOut) =>
    ((chunk: string | Uint8Array) => {
      output += typeof chunk === "string" ? chunk : "";
      return real(chunk);
    }) as typeof process.stdout.write;
  process.stdout.write = capture(realOut);
  process.stderr.write = capture(realErr);
}
function restoreLogs() {
  process.stdout.write = realOut;
  process.stderr.write = realErr;
}

async function caughtFrom(run: () => Promise<object | string | undefined>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error) return error;
  }
  return assert.fail("expected an error");
}

describe("user OpenRouter key resolution", () => {
  it("resolveProviderKey prefers the user key and falls back to the stage key", async () => {
    const reader = (values: Record<string, string>) => async (name: string) => values[name];
    const both = { [USER_PARAM]: ` ${KEY} `, [STAGE_PARAM]: "stage-value" };
    assert.equal(await resolveProviderKey("openrouter", "dev", reader(both), "owner-a"), KEY);
    assert.equal(await resolveProviderKey("openrouter", "dev", reader(both), "owner-b"), "stage-value");
    assert.equal(await resolveProviderKey("openrouter", "dev", reader({ ...both, [USER_PARAM]: " " }), "owner-a"), "stage-value");
    assert.equal(await resolveProviderKey("openrouter", "dev", reader(both)), "stage-value");
  });

  it("a failed user key read is an error, not a silent fallback", async () => {
    const read = async (name: string) => {
      if (name === USER_PARAM) throw new Error("AccessDenied");
      return "stage-value";
    };
    await assert.rejects(() => resolveProviderKey("openrouter", "dev", read, "owner-a"), /AccessDenied/);
  });

  it('a userId with "/" throws', async () => {
    assert.equal(userOpenRouterKeyParam("dev", "owner-a"), USER_PARAM);
    for (const bad of ["a/b", "../x", "", "a b", "a.b", "a\n", "*"]) {
      assert.throws(() => userOpenRouterKeyParam("dev", bad), /Invalid user id/);
    }
    await assert.rejects(() => resolveProviderKey("openrouter", "dev", async () => "x", "a/b"), /Invalid user id/);
  });
});

describe("getOpenRouterKeyInfo", () => {
  it("reads usage and limits with a bearer header and a timeout", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const info = await getOpenRouterKeyInfo(KEY, async (input, i) => {
      url = String(input);
      init = i;
      return new Response(JSON.stringify({ data: { usage: 2.5, limit: 10, limit_remaining: 7.5 } }));
    });
    assert.deepEqual(info, { usageUsd: 2.5, limitUsd: 10, remainingUsd: 7.5 });
    assert.equal(url, "https://openrouter.ai/api/v1/key");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${KEY}`);
    assert.ok(init?.signal instanceof AbortSignal);
  });

  it("null limit stays null", async () => {
    const info = await getOpenRouterKeyInfo(KEY, jsonFetch({ data: { usage: 0, limit: null, limit_remaining: null } }));
    assert.deepEqual(info, { usageUsd: 0, limitUsd: null, remainingUsd: null });
  });

  it("every failure is Upstream without the key or the response body", async () => {
    const failures: FetchLike[] = [
      jsonFetch({ error: `bad key ${KEY}` }, 401),
      async () => new Response(`not json ${KEY}`),
      jsonFetch({ data: { usage: KEY } }),
      jsonFetch({ data: { usage: 1 } }),
      async () => {
        throw new TypeError(`"Bearer ${KEY}" is an invalid header value`);
      },
    ];
    for (const fetchFn of failures) {
      const error = await caughtFrom(() => getOpenRouterKeyInfo(KEY, fetchFn));
      assert.ok(error instanceof DomainException);
      assert.equal(error.type, "Upstream");
      assert.equal(`${error.message} ${String(error.cause)} ${error.stack}`.includes(KEY), false);
    }
  });
});

describe("user key storage", () => {
  beforeEach(captureLogs);
  afterEach(restoreLogs);

  // Invoker wiring the real SSM op and settings write
  function wiring(ssmError?: Error) {
    const puts: PutParameterCommand["input"][] = [];
    const updates: string[] = [];
    const ops: string[] = [];
    const ssm = {
      async send(cmd: PutParameterCommand) {
        puts.push(cmd.input);
        if (ssmError) throw ssmError;
        return {};
      },
    };
    const db: DynamoWriteClient = {
      async send(cmd) {
        const { input } = cmd as object as { input: JsonObject };
        updates.push(JSON.stringify(input));
        return { Attributes: { userId: "owner-a", hasOpenRouterKey: true, updatedAt: 5 } };
      },
    };
    const invoker: Invoker = {
      async call(_target, op, payload) {
        ops.push(op);
        const res =
          op === "userKey.save"
            ? await saveUserKey(ssm, "dev", (payload as { apiKey: string }).apiKey, ctx)
            : await setHasOpenRouterKey(db, "VF-UserSettings", ctx);
        return res as never;
      },
    };
    return { puts, updates, ops, invoker };
  }

  it("stores a SecureString, then sets the flag, and answers without the key", async () => {
    const w = wiring();
    const res = await saveKeyCommand(w.invoker, { apiKey: ` ${KEY} ` }, ctx);
    assert.deepEqual(res, ok({ hasOpenRouterKey: true }));
    assert.deepEqual(w.puts, [{ Name: USER_PARAM, Value: KEY, Type: "SecureString", Overwrite: true }]);
    assert.deepEqual(w.ops, ["userKey.save", "userRepo.setHasOpenRouterKey"]);
    const update = JSON.parse(w.updates[0]!) as { Key: JsonObject; UpdateExpression: string };
    assert.deepEqual(update.Key, { userId: "owner-a" });
    assert.equal(update.UpdateExpression, "SET hasOpenRouterKey = :hasKey, updatedAt = :now");
    assert.equal(w.updates[0]!.includes(KEY), false);
    assert.equal(output.includes(KEY), false);
  });

  it("save response and errors never contain the key", async () => {
    // SSM validation errors can quote the rejected value
    const w = wiring(Object.assign(new Error(`Value '${KEY}' failed to satisfy constraint`), { name: "ValidationException" }));
    const failed = await saveKeyCommand(w.invoker, { apiKey: KEY }, ctx);
    assert.equal(!failed.ok && failed.error.type, "Upstream");
    assert.deepEqual(w.ops, ["userKey.save"]);
    assert.equal(JSON.stringify(failed).includes(KEY), false);
    assert.match(output, /ValidationException/);
    assert.equal(output.includes(KEY), false);

    // The key may be sent in the wrong place or shape
    const bodies: JsonObject[] = [
      { [KEY]: "x" },
      { apiKey: "ok", [KEY]: "x" },
      { apiKey: { [KEY]: 1 } },
      { apiKey: `${KEY}\n${KEY}` },
      { apiKey: `${KEY}é` },
      { apiKey: KEY.repeat(20) },
      { apiKey: "" },
      {},
    ];
    for (const body of bodies) {
      const calls = wiring();
      const res = await saveKeyCommand(calls.invoker, body, ctx);
      assert.equal(!res.ok && res.error.type, "Validation");
      assert.equal(JSON.stringify(res).includes(KEY), false);
      assert.deepEqual(calls.ops, []);
    }
    assert.equal(output.includes(KEY), false);
  });

  it("delete removes only the caller's parameter and clears the flag", async () => {
    const names: string[] = [];
    const ops: string[] = [];
    const client = {
      send: async (command: { input: { Name?: string } }) => {
        names.push(command.input.Name ?? "");
        throw Object.assign(new Error("gone"), { name: "ParameterNotFound" });
      },
    };
    const res = await deleteKeyCommand(
      {
        call: async (_target, op) => {
          ops.push(op);
          return (op === "userKey.delete" ? await deleteUserKey(client, "dev", ctx) : ok({ hasOpenRouterKey: false })) as never;
        },
      },
      ctx,
    );
    assert.deepEqual(res, ok({ hasOpenRouterKey: false }));
    assert.deepEqual(names, [USER_PARAM]);
    assert.deepEqual(ops, ["userKey.delete", "userRepo.clearHasOpenRouterKey"]);
  });

  it("key status reads only the caller's own key", async () => {
    const names: string[] = [];
    const reader = (value?: string) => async (name: string) => {
      names.push(name);
      return value;
    };
    const status = (value: string | undefined, fetchFn: FetchLike) =>
      keyStatusQuery({ call: async () => (await getUserKeyStatus(reader(value), "dev", ctx, fetchFn)) as never }, ctx);
    const noFetch: FetchLike = async () => assert.fail("no request without a key");

    assert.deepEqual(await status(undefined, noFetch), ok({ configured: false }));
    assert.deepEqual(
      await status(KEY, jsonFetch({ data: { usage: 1, limit: null, limit_remaining: null } })),
      ok({ configured: true, usageUsd: 1, limitUsd: null, remainingUsd: null }),
    );
    const failed = await status(KEY, jsonFetch({ error: KEY }, 401));
    assert.equal(!failed.ok && failed.error.type, "Upstream");
    assert.equal(JSON.stringify(failed).includes(KEY), false);
    assert.deepEqual([...new Set(names)], [USER_PARAM]);
  });
});

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsApiHandler } = await import("@vf/channels/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

describe("user key routes", () => {
  const event = (method: string, body?: JsonObject) =>
    ({
      rawPath: "/me/openrouter-key",
      headers: {},
      body: body ? JSON.stringify(body) : undefined,
      requestContext: {
        requestId: "req-1",
        http: { method, path: "/me/openrouter-key" },
        authorizer: { jwt: { claims: { sub: "owner-a", "cognito:groups": ["ADMIN"] }, scopes: [] } },
      },
    }) as never;

  it("serves GET and PUT /me/openrouter-key and never echoes the key", async () => {
    const ops: string[] = [];
    const respond = (data: JsonObject) =>
      createChannelsApiHandler({ call: async (_target, op) => (ops.push(op), ok(data) as never) }, "dev");

    const got = await respond({ configured: false })(event("GET"));
    assert.deepEqual(JSON.parse(got.body!).data, { configured: false });
    const put = await respond({ hasOpenRouterKey: true })(event("PUT", { apiKey: KEY }));
    assert.equal(put.statusCode, 200);
    assert.deepEqual(JSON.parse(put.body!).data, { hasOpenRouterKey: true });
    assert.deepEqual(ops, ["channels.query.keyStatus", "channels.command.saveKey"]);

    // Unexpected layer fields are refused, not returned
    const leaky = await respond({ hasOpenRouterKey: true, apiKey: KEY })(event("PUT", { apiKey: KEY }));
    assert.equal(leaky.statusCode, 502);
    for (const body of [{ [KEY]: "x" }, { apiKey: "ok", [KEY]: 1 }, { apiKey: `${KEY} ${KEY}` }]) {
      const bad = await respond({})(event("PUT", body));
      assert.equal(bad.statusCode, 400);
      assert.equal(bad.body!.includes(KEY), false);
    }
    assert.equal(leaky.body!.includes(KEY), false);
    assert.equal(ops.length, 3);
  });
});
