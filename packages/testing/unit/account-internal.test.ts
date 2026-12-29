// Node built-in test runner, assertions and filesystem helpers
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Shared contracts and the list of calls between services
import {
  DriveTokenContractSchema,
  EnvKey,
  ok,
  OpenRouterKeyContractSchema,
  SERVICE_CALLS,
  type JsonValue,
  type LayerRequest,
  type RequestContext,
} from "@vf/shared";

// Runtime secret reader and function names
import { serviceFunctionName, type SecureReader } from "@vf/runtime";

// Load the composition roots with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const restoreStage = () => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
};
const { createOpenRouterKeyHandler } = await import("@vf/account/internal/openRouterKey.handler");
const { createDriveTokenHandler } = await import("@vf/account/internal/driveToken.handler");
restoreStage();

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };
const USER_KEY = "unit-test-user-value";
const STAGE_KEY = "unit-test-stage-value";
const CLIENT_SECRET = "unit-test-client-value";
const REFRESH = "unit-test-refresh-value";
const ACCESS = "unit-test-access-value";
const HIDDEN = [USER_KEY, STAGE_KEY, CLIENT_SECRET, REFRESH, ACCESS];
const USER_PARAM = "/vf-secrets/dev/users/owner-a/openrouter-key";
const STAGE_PARAM = "/vf/dev/openrouter/api-key";
const DRIVE_PARAM = "/vf-secrets/dev/users/owner-a/google-drive";
const CREDENTIALS = JSON.stringify({ clientId: "client-id", clientSecret: CLIENT_SECRET, refreshToken: REFRESH });
const UNSAFE_OWNERS = ["", "a/b", "../x", "*", "a b", "a\n"];

const request = (op: string, ownerId = ctx.ownerId): LayerRequest<JsonValue> => ({ op, payload: {}, ctx: { ...ctx, ownerId } });

// Capture everything written to stdout and stderr, with the most verbose logging on
let output = "";
const realOut = process.stdout.write.bind(process.stdout);
const realErr = process.stderr.write.bind(process.stderr);
const prevStacks = process.env[EnvKey.LogStacks];
beforeEach(() => {
  output = "";
  process.env[EnvKey.LogStacks] = "1";
  const capture = (real: typeof realOut) =>
    ((chunk: string | Uint8Array) => {
      output += typeof chunk === "string" ? chunk : "";
      return real(chunk);
    }) as typeof process.stdout.write;
  process.stdout.write = capture(realOut);
  process.stderr.write = capture(realErr);
});
afterEach(() => {
  process.stdout.write = realOut;
  process.stderr.write = realErr;
  if (prevStacks === undefined) delete process.env[EnvKey.LogStacks];
  else process.env[EnvKey.LogStacks] = prevStacks;
});

// Nothing hidden may appear in the logs or in the given answers
function assertClean(...results: object[]) {
  for (const hidden of HIDDEN) {
    assert.equal(output.includes(hidden), false, `log contains ${hidden}`);
    assert.equal(JSON.stringify(results).includes(hidden), false, `answer contains ${hidden}`);
  }
}

// Reader over fixed parameters that records what was read
function reader(values: Record<string, string>): { read: SecureReader; names: string[] } {
  const names: string[] = [];
  return { names, read: async (name) => (names.push(name), values[name]) };
}

const deniedReader: SecureReader = async () => {
  throw Object.assign(new Error(`denied ${USER_KEY} ${CLIENT_SECRET}`), { name: "AccessDeniedException" });
};

describe("secret.openRouterKey", () => {
  const OP = "secret.openRouterKey";

  it("returns the user's own key, trimmed, without reading the stage key", async () => {
    const r = reader({ [USER_PARAM]: ` ${USER_KEY}\n`, [STAGE_PARAM]: STAGE_KEY });
    const res = await createOpenRouterKeyHandler(r.read, "dev")(request(OP));
    assert.deepEqual(res, ok({ apiKey: USER_KEY }));
    assert.ok(res.ok && OpenRouterKeyContractSchema.safeParse(res.data).success);
    assert.deepEqual(r.names, [USER_PARAM]);
    assertClean();
  });

  it("falls back to the stage key", async () => {
    const own: Array<Record<string, string>> = [{}, { [USER_PARAM]: " " }];
    for (const params of own) {
      const r = reader({ ...params, [STAGE_PARAM]: STAGE_KEY });
      assert.deepEqual(await createOpenRouterKeyHandler(r.read, "dev")(request(OP)), ok({ apiKey: STAGE_KEY }));
      assert.deepEqual(r.names, [USER_PARAM, STAGE_PARAM]);
    }
    assertClean();
  });

  it("answers Policy when there is no key at all", async () => {
    const empty: Array<Record<string, string>> = [{}, { [STAGE_PARAM]: "  " }];
    for (const values of empty) {
      const res = await createOpenRouterKeyHandler(reader(values).read, "dev")(request(OP));
      assert.equal(!res.ok && res.error.type, "Policy");
    }
  });

  it("a failed read is Upstream, not a silent fallback, and its message stays out of the logs", async () => {
    const read: SecureReader = async (name) => (name === USER_PARAM ? deniedReader(name) : STAGE_KEY);
    const res = await createOpenRouterKeyHandler(read, "dev")(request(OP));
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.match(output, /AccessDeniedException/);
    assertClean(res);
  });

  it("rejects an unsafe ownerId before any read", async () => {
    for (const ownerId of UNSAFE_OWNERS) {
      const r = reader({ [STAGE_PARAM]: STAGE_KEY });
      const res = await createOpenRouterKeyHandler(r.read, "dev")(request(OP, ownerId));
      assert.equal(!res.ok && res.error.type, "Validation", JSON.stringify(ownerId));
      assert.deepEqual(r.names, []);
    }
  });

  it("accepts no other op", async () => {
    const r = reader({ [USER_PARAM]: USER_KEY, [DRIVE_PARAM]: CREDENTIALS });
    for (const op of ["secret.driveAccessToken", "userKey.status", "toString"]) {
      const res = await createOpenRouterKeyHandler(r.read, "dev")(request(op));
      assert.equal(!res.ok && res.error.type, "Validation");
    }
    assert.deepEqual(r.names, []);
  });
});

describe("secret.driveAccessToken", () => {
  const OP = "secret.driveAccessToken";
  const NOW = 1_800_000_000_000;

  // Handler over stored credentials and scripted Google replies
  function world(replies: Array<() => Response>, params: Record<string, string> = { [DRIVE_PARAM]: CREDENTIALS }) {
    const r = reader(params);
    const sent: Array<{ url: string; body: Record<string, string> }> = [];
    const sleeps: number[] = [];
    const handler = createDriveTokenHandler({
      read: r.read,
      stage: "dev",
      now: () => NOW,
      sleep: async (ms) => void sleeps.push(ms),
      fetch: (async (url: string, init: RequestInit) => {
        assert.ok(init.signal instanceof AbortSignal);
        sent.push({ url, body: Object.fromEntries(init.body as URLSearchParams) });
        return (replies.shift() ?? assert.fail("unexpected request"))();
      }) as typeof fetch,
    });
    return { handler, sent, sleeps, names: r.names };
  }
  const granted = () => Response.json({ access_token: ACCESS, expires_in: 3600, refresh_token: REFRESH, scope: "s" });

  it("answers not connected without a usable link, and never logs a broken one", async () => {
    const broken = ["", `${REFRESH} is not JSON`, `{"refreshToken":"${REFRESH}"}`].map((stored) => ({ [DRIVE_PARAM]: stored }));
    for (const params of [{}, ...broken]) {
      const w = world([], params);
      const res = await w.handler(request(OP));
      assert.deepEqual(res, ok({ connected: false }));
      assert.deepEqual(w.names, [DRIVE_PARAM]);
    }
    assertClean();
  });

  it("returns only an access token and its expiry in epoch milliseconds", async () => {
    const w = world([granted]);
    const res = await w.handler(request(OP));
    assert.deepEqual(res, ok({ connected: true, accessToken: ACCESS, expiresAt: NOW + 3_600_000 }));
    assert.ok(res.ok && DriveTokenContractSchema.safeParse(res.data).success);
    const text = JSON.stringify(res);
    for (const hidden of ["refreshToken", "clientSecret", REFRESH, CLIENT_SECRET]) assert.equal(text.includes(hidden), false, hidden);
    assert.deepEqual(w.sent, [
      {
        url: "https://oauth2.googleapis.com/token",
        body: { grant_type: "refresh_token", client_id: "client-id", client_secret: CLIENT_SECRET, refresh_token: REFRESH },
      },
    ]);
    assertClean();
  });

  it("tries again after a temporary failure", async () => {
    const w = world([
      () => new Response("down", { status: 503 }),
      () => {
        throw new TypeError(`fetch failed ${REFRESH}`);
      },
      granted,
    ]);
    assert.equal((await w.handler(request(OP))).ok, true);
    assert.equal(w.sleeps.length, 2);
    assertClean();
  });

  it("every failure is Upstream without the credentials or Google's answer", async () => {
    const down = () => new Response(REFRESH, { status: 500 });
    const failures: Array<Array<() => Response>> = [
      [down, down, down],
      [() => Response.json({ error: "invalid_client", error_description: CLIENT_SECRET }, { status: 401 })],
      [() => new Response(`${REFRESH} ${ACCESS}`)],
      [() => Response.json({ access_token: ACCESS })],
      [() => Response.json({ access_token: ACCESS, expires_in: 0 })],
    ];
    for (const replies of failures) {
      const w = world(replies);
      const res = await w.handler(request(OP));
      assert.equal(!res.ok && res.error.type, "Upstream");
      assert.equal(replies.length, 0);
      assertClean(res);
    }
  });

  it("tells the owner to connect again when the grant was revoked", async () => {
    const w = world([() => Response.json({ error: "invalid_grant" }, { status: 400 })]);
    const res = await w.handler(request(OP));
    assert.equal(!res.ok && res.error.message, "Google Drive link expired. Connect it again in the dashboard Settings.");
  });

  it("a failed read is Upstream, not an unlinked Drive", async () => {
    const handler = createDriveTokenHandler({ read: deniedReader, stage: "dev", fetch: globalThis.fetch });
    const res = await handler(request(OP));
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.match(output, /AccessDeniedException/);
    assertClean(res);
  });

  it("rejects an unsafe ownerId before any read", async () => {
    for (const ownerId of UNSAFE_OWNERS) {
      const w = world([]);
      const res = await w.handler(request(OP, ownerId));
      assert.equal(!res.ok && res.error.type, "Validation", JSON.stringify(ownerId));
      assert.deepEqual(w.names, []);
    }
  });

  it("accepts no other op", async () => {
    const w = world([]);
    for (const op of ["secret.openRouterKey", "userDrive.status", "constructor"]) {
      const res = await w.handler(request(op));
      assert.equal(!res.ok && res.error.type, "Validation");
    }
    assert.deepEqual(w.names, []);
  });
});

describe("account internal functions wiring", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), "services/account", path), "utf8").replace(/\s+/g, " ");

  it("each secret has its own function, with its deployed name and only its own parameters", () => {
    const src = read("infra/internal.infrastructure.ts");
    const functions = src.split("new sst.aws.Function(").slice(1);
    assert.equal(functions.length, 2);
    const [key, drive] = functions as [string, string];
    assert.match(key, /handler: "internal\/openRouterKey\.handler\.handler"/);
    assert.match(key, /permissions: \[\{ actions: \["ssm:GetParameter"\], resources: \[stageKeyArn, userKeysArn\] \}\]/);
    assert.match(drive, /handler: "internal\/driveToken\.handler\.handler"/);
    assert.match(drive, /permissions: \[\{ actions: \["ssm:GetParameter"\], resources: \[userDriveArn\] \}\]/);
    assert.match(src, /userKeysArn = [^;]*`\/vf-secrets\/\$\{stage\}\/users\/\*\/openrouter-key`/);
    assert.match(src, /userDriveArn = [^;]*`\/vf-secrets\/\$\{stage\}\/users\/\*\/google-drive`/);

    // The app names a function after its resource name without the service prefix
    const names = functions.map((text) => /^\s*"Account(\w+)"/.exec(text)?.[1]?.toLowerCase());
    assert.deepEqual(names, SERVICE_CALLS.filter((call) => call.owner === "account").map((call) => call.fn));
    assert.equal(serviceFunctionName("live", "account", "openrouterkey"), "vf-account-openrouterkey");
    assert.match(read("sst.config.ts"), /args\.name \?\?= isLive \? `vf-account-\$\{fn\}` : `vf-dev-account-\$\{fn\}`/);
  });
});
