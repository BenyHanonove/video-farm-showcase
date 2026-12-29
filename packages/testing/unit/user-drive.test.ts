// Node built-in test runner, assertions and hashing
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Shared contracts
import { EnvKey, err, ok, type Invoker, type JsonObject, type JsonValue, type RequestContext } from "@vf/shared";

// Runtime parameter names and credential parsing
import { parseDriveCredentials, userDriveParam, userDrivePendingParam, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Drive link modules under test
import { authorizeDriveCommand } from "@vf/channels/application/commands/drive/drive.authorize";
import { completeDriveCommand } from "@vf/channels/application/commands/drive/drive.complete";
import { disconnectDriveCommand } from "@vf/channels/application/commands/drive/drive.disconnect";
import { driveStatusQuery } from "@vf/channels/application/queries/drive/drive.status";
import { authorizeDrive, completeDrive, disconnectDrive, getDriveLink, type DriveLinkDeps } from "@vf/channels/infrastructure/drive/driveLink.ops";
import { getDriveLinkedAt, getUserSettings } from "@vf/channels/infrastructure/user/read.repository";
import { setDriveLinkedAt } from "@vf/channels/infrastructure/user/write.repository";

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };
const other: RequestContext = { ...ctx, ownerId: "owner-b" };
const PARAM = "/vf-secrets/dev/users/owner-a/google-drive";
const PENDING = `${PARAM}-pending`;
const CLIENT_ID = "123-abc.apps.googleusercontent.com";
const CLIENT_SECRET = "unit-test-client-value";
const REFRESH = "unit-test-refresh-value";
const CODE = "unit-test-code-value";
const REDIRECT = "https://dashboard.example.com/dashboard/settings";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const HIDDEN = [CLIENT_SECRET, REFRESH, CODE];
const CREDENTIALS = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH };

const named = (name: string) => Object.assign(new Error(`rejected ${CLIENT_SECRET} ${REFRESH}`), { name });

// In-memory SSM, settings row and Google, behind the real ops
function makeWorld(stored: Record<string, string> = {}) {
  const params = new Map(Object.entries(stored));
  const writes: JsonObject[] = [];
  const google: Array<{ url: string; body: Record<string, string> }> = [];
  const row: JsonObject = {};
  const ops: string[] = [];
  const clock = { now: 1_000_000 };
  const fail: { put?: string; delete?: string; row?: boolean } = {};
  const reply = { next: (): Response => Response.json({ access_token: "a", refresh_token: REFRESH, scope: SCOPE }) };

  const deps: DriveLinkDeps = {
    stage: "dev",
    now: () => clock.now,
    read: async (name) => params.get(name),
    ssm: {
      async send(cmd) {
        const input = cmd.input as { Name: string; Value?: string };
        const isPut = cmd.constructor.name === "PutParameterCommand";
        const failure = isPut ? fail.put : fail.delete;
        if (failure) throw named(failure);
        if (isPut) {
          writes.push(input as JsonObject);
          params.set(input.Name, input.Value ?? "");
        } else if (!params.delete(input.Name)) throw named("ParameterNotFound");
        return {};
      },
    },
    fetch: (async (url: string, init: RequestInit) => {
      assert.ok(init.signal instanceof AbortSignal);
      google.push({ url, body: Object.fromEntries(init.body as URLSearchParams) });
      return reply.next();
    }) as typeof fetch,
  };
  const db = {
    async send(cmd: { input: object }) {
      const input = cmd.input as { UpdateExpression?: string; ExpressionAttributeValues?: JsonObject };
      if (!input.UpdateExpression) return Object.keys(row).length > 0 ? { Item: { ...row } } : {};
      const values = input.ExpressionAttributeValues ?? {};
      Object.assign(row, { userId: "owner-a", hasOpenRouterKey: row.hasOpenRouterKey ?? false, updatedAt: values[":now"]! });
      if (":linkedAt" in values) row.driveLinkedAt = values[":linkedAt"]!;
      if (input.UpdateExpression.includes("REMOVE driveLinkedAt")) delete row.driveLinkedAt;
      return { Attributes: { ...row } };
    },
  };
  const invoker: Invoker = {
    async call(_target, op, payload, c) {
      ops.push(op);
      if (fail.row && op === "userRepo.setDriveLinkedAt") return err("Upstream", "dynamo down");
      const run: Record<string, () => Promise<object>> = {
        "userDrive.authorize": () => authorizeDrive(deps, payload as { redirectUri: string }, c),
        "userDrive.complete": () => completeDrive(deps, payload as { code: string; state: string }, c),
        "userDrive.disconnect": () => disconnectDrive(deps, c),
        "userDrive.status": () => getDriveLink(deps, c),
        "userRepo.setDriveLinkedAt": () =>
          setDriveLinkedAt(db as object as DynamoWriteClient, "VF-UserSettings", c, (payload as { linkedAt: number }).linkedAt),
        "userRepo.clearDriveLinkedAt": () => setDriveLinkedAt(db as object as DynamoWriteClient, "VF-UserSettings", c),
        "userRead.driveLinkedAt": () => getDriveLinkedAt(db as object as DynamoReadClient, "VF-UserSettings", c),
      };
      return (await run[op]!()) as never;
    },
  };
  const authorize = (input: JsonObject = { redirectUri: REDIRECT, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }) =>
    authorizeDriveCommand(invoker, input, ctx);
  const start = async (input?: JsonObject) => {
    const res = await authorize(input);
    assert.ok(res.ok, JSON.stringify(res));
    return new URL(res.data.consentUrl).searchParams;
  };
  const complete = (state: string, c = ctx, code = CODE) => completeDriveCommand(invoker, { code, state }, c);
  return { params, writes, google, row, ops, clock, fail, reply, db, invoker, authorize, start, complete };
}

// Capture everything written to stdout and stderr during a test
let output = "";
const realOut = process.stdout.write.bind(process.stdout);
const realErr = process.stderr.write.bind(process.stderr);
beforeEach(() => {
  output = "";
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
});

function assertClean(...results: object[]) {
  for (const hidden of HIDDEN) {
    assert.equal(output.includes(hidden), false, `log contains ${hidden}`);
    assert.equal(JSON.stringify(results).includes(hidden), false, `answer contains ${hidden}`);
  }
}

describe("Drive parameters", () => {
  it("live beside the OpenRouter key and reject an unsafe user id", () => {
    assert.equal(userDriveParam("dev", "owner-a"), PARAM);
    assert.equal(userDrivePendingParam("dev", "owner-a"), PENDING);
    for (const bad of ["a/b", "", "*", "../x"]) {
      assert.throws(() => userDriveParam("dev", bad), /Invalid user id/);
      assert.throws(() => userDrivePendingParam("dev", bad), /Invalid user id/);
    }
  });

  it("only complete credentials count", () => {
    assert.deepEqual(parseDriveCredentials(JSON.stringify(CREDENTIALS)), CREDENTIALS);
    for (const bad of [undefined, "", "raw", "{}", JSON.stringify({ ...CREDENTIALS, refreshToken: "" })]) {
      assert.equal(parseDriveCredentials(bad), undefined);
    }
  });
});

describe("Drive authorize", () => {
  it("answers with a PKCE consent link and stores the pending link as a SecureString", async () => {
    const w = makeWorld();
    const res = await w.authorize();
    assert.ok(res.ok);
    const url = new URL(res.data.consentUrl);
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    const { state, code_challenge: challenge, ...rest } = Object.fromEntries(url.searchParams);
    assert.deepEqual(rest, {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent",
      code_challenge_method: "S256",
    });
    assert.match(state!, /^[A-Za-z0-9_-]{43}$/);

    assert.equal(w.writes.length, 1);
    const { Value, ...put } = w.writes[0]!;
    assert.deepEqual(put, { Name: PENDING, Type: "SecureString", Overwrite: true });
    const pending = JSON.parse(String(Value)) as { codeVerifier: string };
    assert.equal(createHash("sha256").update(pending.codeVerifier).digest("base64url"), challenge);
    assert.equal(res.data.consentUrl.includes(pending.codeVerifier), false);
    assertClean(res);
  });

  it("uses a new state and verifier each time", async () => {
    const w = makeWorld();
    const [a, b] = [await w.start(), await w.start()];
    assert.notEqual(a.get("state"), b.get("state"));
    assert.notEqual(a.get("code_challenge"), b.get("code_challenge"));
  });

  it("reuses the stored client, and asks for one when nothing is stored", async () => {
    const linked = makeWorld({ [PARAM]: JSON.stringify(CREDENTIALS) });
    assert.equal((await linked.start({ redirectUri: REDIRECT })).get("client_id"), CLIENT_ID);
    assert.equal(linked.params.get(PARAM), JSON.stringify(CREDENTIALS));

    const res = await makeWorld().authorize({ redirectUri: REDIRECT });
    assert.equal(!res.ok && res.error.type, "Validation");
  });

  it("accepts https, and http only on this computer", async () => {
    for (const good of ["http://localhost:5173/dashboard/settings", "http://127.0.0.1:5173/dashboard/settings", REDIRECT]) {
      assert.equal((await makeWorld().start({ redirectUri: good, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET })).get("redirect_uri"), good);
    }
    for (const bad of [
      "http://dashboard.example.com/x",
      "http://localhost.example.com/x",
      "http://localhost@example.com/x",
      "https://user:pass@example.com/x",
      "https://example.com/x?a=1",
      "https://example.com/x#a",
      "https://example.com/a b",
      "javascript:alert(1)",
      "/dashboard/settings",
      "",
    ]) {
      const w = makeWorld();
      const res = await w.authorize({ redirectUri: bad, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
      assert.equal(!res.ok && res.error.type, "Validation", bad);
      assert.deepEqual(w.ops, []);
    }
  });

  it("rejects half a client, swapped fields and unknown fields without echoing them", async () => {
    const bodies: JsonObject[] = [
      { redirectUri: REDIRECT, clientId: CLIENT_ID },
      { redirectUri: REDIRECT, clientSecret: CLIENT_SECRET },
      { redirectUri: REDIRECT, clientId: CLIENT_SECRET, clientSecret: CLIENT_ID },
      { redirectUri: REDIRECT, clientId: CLIENT_ID, clientSecret: `${CLIENT_SECRET} x` },
      { redirectUri: REDIRECT, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, [CLIENT_SECRET]: 1 },
      {},
    ];
    for (const body of bodies) {
      const w = makeWorld();
      const res = await w.authorize(body);
      assert.equal(!res.ok && res.error.type, "Validation");
      assert.deepEqual(w.ops, []);
      assertClean(res);
    }
  });

  it("hides what SSM says when it refuses the write", async () => {
    const w = makeWorld();
    w.fail.put = "ValidationException";
    const res = await w.authorize();
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.match(output, /ValidationException/);
    assertClean(res);
  });
});

describe("Drive complete", () => {
  it("exchanges the code, stores the credentials and records the date", async () => {
    const w = makeWorld();
    const query = await w.start();
    const verifier = (JSON.parse(w.params.get(PENDING)!) as { codeVerifier: string }).codeVerifier;
    const res = await w.complete(query.get("state")!);
    assert.deepEqual(res, ok({ connected: true, connectedAt: w.clock.now }));
    assert.deepEqual(w.google, [
      {
        url: "https://oauth2.googleapis.com/token",
        body: {
          grant_type: "authorization_code",
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: CODE,
          code_verifier: verifier,
          redirect_uri: REDIRECT,
        },
      },
    ]);
    const { Value, ...put } = w.writes.at(-1)!;
    assert.deepEqual(put, { Name: PARAM, Type: "SecureString", Overwrite: true });
    assert.deepEqual(JSON.parse(String(Value)), CREDENTIALS);
    assert.deepEqual([...w.params.keys()], [PARAM]);
    assert.equal(w.row.driveLinkedAt, w.clock.now);
    assertClean(res, w.row);
  });

  it("works once", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    const both = await Promise.all([w.complete(state), w.complete(state)]);
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
    assert.equal(w.google.length, 1);
    const again = await w.complete(state);
    assert.equal(!again.ok && again.error.type, "Validation");
  });

  it("refuses a wrong state without spending the pending link", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    const res = await w.complete("x".repeat(43));
    assert.equal(!res.ok && res.error.type, "Validation");
    assert.deepEqual(w.google, []);
    assert.equal((await w.complete(state)).ok, true);
  });

  it("refuses another user's state", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    const res = await w.complete(state, other);
    assert.equal(!res.ok && res.error.type, "Validation");
    assert.deepEqual(w.google, []);
    assert.ok(w.params.has(PENDING));
  });

  it("refuses and removes a link older than 10 minutes", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    w.clock.now += 10 * 60_000;
    const res = await w.complete(state);
    assert.equal(!res.ok && res.error.type, "Validation");
    assert.deepEqual(w.google, []);
    assert.equal(w.params.has(PENDING), false);
  });

  it("does not exchange when the pending link cannot be removed", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    w.fail.delete = "InternalServerError";
    const res = await w.complete(state);
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.deepEqual(w.google, []);
    assertClean(res);
  });

  it("keeps the working credentials when Google refuses, and never echoes its answer", async () => {
    const old = JSON.stringify({ ...CREDENTIALS, refreshToken: "older" });
    const replies: Array<() => Response> = [
      () => new Response(`${CLIENT_SECRET} ${CODE}`, { status: 400 }),
      () => Response.json({ error: "invalid_client", error_description: CLIENT_SECRET }, { status: 401 }),
      () => new Response("down", { status: 503 }),
      () => Response.json({ access_token: "a", scope: SCOPE }),
      () => Response.json({ refresh_token: REFRESH, scope: "openid" }),
      () => new Response(REFRESH),
      () => {
        throw new TypeError(`fetch failed ${CLIENT_SECRET} ${CODE}`);
      },
    ];
    for (const next of replies) {
      const w = makeWorld({ [PARAM]: old });
      const state = (await w.start({ redirectUri: REDIRECT })).get("state")!;
      w.reply.next = next;
      const res = await w.complete(state);
      assert.equal(res.ok, false);
      assert.equal(w.params.get(PARAM), old);
      assert.equal(w.row.driveLinkedAt, undefined);
      assertClean(res);
    }
  });

  it("is linked even when the date could not be saved, because the code is already spent", async () => {
    const w = makeWorld();
    const state = (await w.start()).get("state")!;
    w.fail.row = true;
    assert.equal((await w.complete(state)).ok, true);
    assert.deepEqual(await driveStatusQuery(w.invoker, ctx), ok({ connected: true, hasClientId: true }));
  });

  it("rejects a malformed code or state", async () => {
    const w = makeWorld();
    for (const body of [{}, { code: CODE }, { state: "s" }, { code: "a b", state: "s" }, { code: CODE.repeat(200), state: "s" }, { code: CODE, state: "s", [CODE]: 1 }]) {
      const res = await completeDriveCommand(w.invoker, body as JsonObject, ctx);
      assert.equal(!res.ok && res.error.type, "Validation");
      assertClean(res);
    }
    assert.deepEqual(w.ops, []);
  });
});

describe("Drive status and disconnect", () => {
  it("reports the link and its date, never the client", async () => {
    const w = makeWorld();
    assert.deepEqual(await driveStatusQuery(w.invoker, ctx), ok({ connected: false, hasClientId: false }));
    await w.complete((await w.start()).get("state")!);
    assert.deepEqual(await driveStatusQuery(w.invoker, ctx), ok({ connected: true, connectedAt: w.clock.now, hasClientId: true }));
  });

  it("revokes at Google in the body, removes both parameters and the date", async () => {
    const w = makeWorld({ [PARAM]: JSON.stringify(CREDENTIALS), [PENDING]: "{}" });
    Object.assign(w.row, { userId: "owner-a", hasOpenRouterKey: true, updatedAt: 1, driveLinkedAt: 5 });
    const res = await disconnectDriveCommand(w.invoker, ctx);
    assert.deepEqual(res, ok({ connected: false }));
    assert.deepEqual(w.google, [{ url: "https://oauth2.googleapis.com/revoke", body: { token: REFRESH } }]);
    assert.equal(w.params.size, 0);
    assert.equal("driveLinkedAt" in w.row, false);
    assert.equal(w.row.hasOpenRouterKey, true);
    assertClean(res);
  });

  it("disconnects although Google fails or nothing is linked", async () => {
    const down = makeWorld({ [PARAM]: JSON.stringify(CREDENTIALS) });
    down.reply.next = () => {
      throw new Error(`fetch failed ${REFRESH}`);
    };
    assert.deepEqual(await disconnectDriveCommand(down.invoker, ctx), ok({ connected: false }));
    assert.equal(down.params.size, 0);
    const empty = makeWorld();
    assert.deepEqual(await disconnectDriveCommand(empty.invoker, ctx), ok({ connected: false }));
    assert.deepEqual(empty.google, []);
    assertClean();
  });

  it("reports a parameter that could not be removed", async () => {
    const w = makeWorld({ [PARAM]: JSON.stringify(CREDENTIALS) });
    w.fail.delete = "AccessDeniedException";
    const res = await disconnectDriveCommand(w.invoker, ctx);
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.deepEqual(w.ops, ["userDrive.disconnect"]);
    assertClean(res);
  });

  it("the link date stays out of the user models answer", async () => {
    const w = makeWorld();
    Object.assign(w.row, { userId: "owner-a", hasOpenRouterKey: false, updatedAt: 1, driveLinkedAt: 5 });
    const res = await getUserSettings(w.db as object as DynamoReadClient, "VF-UserSettings", ctx);
    assert.deepEqual(res, ok({ hasOpenRouterKey: false, updatedAt: 1 }));
  });
});

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsApiHandler } = await import("@vf/channels/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

describe("Drive routes", () => {
  const event = (method: string, path: string, body?: JsonObject) =>
    ({
      rawPath: path,
      headers: {},
      body: body ? JSON.stringify(body) : undefined,
      requestContext: {
        requestId: "req-1",
        http: { method, path },
        authorizer: { jwt: { claims: { sub: "owner-a", "cognito:groups": ["ADMIN"] }, scopes: [] } },
      },
    }) as never;
  const respond = (data: JsonValue, ops: string[] = []) =>
    createChannelsApiHandler({ call: async (_target, op) => (ops.push(op), ok(data) as never) }, "dev");
  const authorizeBody = { redirectUri: REDIRECT, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET };

  it("serves the four routes", async () => {
    const ops: string[] = [];
    const cases: Array<[string, string, JsonObject | undefined, JsonObject]> = [
      ["GET", "/me/drive", undefined, { connected: false, hasClientId: false }],
      ["POST", "/me/drive/authorize", authorizeBody, { consentUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }],
      ["POST", "/me/drive/complete", { code: CODE, state: "s" }, { connected: true, connectedAt: 5 }],
      ["DELETE", "/me/drive", undefined, { connected: false }],
    ];
    for (const [method, path, body, data] of cases) {
      const res = await respond(data, ops)(event(method, path, body));
      assert.equal(res.statusCode, 200, `${method} ${path}`);
      assert.deepEqual(JSON.parse(res.body!).data, data);
      // An unexpected layer field is refused, not returned
      const leaky = await respond({ ...data, clientSecret: CLIENT_SECRET })(event(method, path, body));
      assert.equal(leaky.statusCode, 502, `${method} ${path}`);
      assert.equal(leaky.body!.includes(CLIENT_SECRET), false);
    }
    assert.deepEqual(ops, ["channels.query.driveStatus", "channels.command.authorizeDrive", "channels.command.completeDrive", "channels.command.disconnectDrive"]);
  });

  it("answers 400 to a bad body without echoing it", async () => {
    for (const [path, body] of [
      ["/me/drive/authorize", { ...authorizeBody, [CLIENT_SECRET]: 1 }],
      ["/me/drive/authorize", { ...authorizeBody, redirectUri: "http://example.com" }],
      ["/me/drive/complete", { code: CODE }],
    ] as const) {
      const ops: string[] = [];
      const res = await respond({}, ops)(event("POST", path, body));
      assert.equal(res.statusCode, 400);
      for (const hidden of HIDDEN) assert.equal(res.body!.includes(hidden), false);
      assert.deepEqual(ops, []);
    }
  });

  it("passes a layer error on", async () => {
    const api = createChannelsApiHandler({ call: async () => err("Validation", "Start again") as never }, "dev");
    assert.equal((await api(event("POST", "/me/drive/complete", { code: CODE, state: "s" }))).statusCode, 400);
  });
});
