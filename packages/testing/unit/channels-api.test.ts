// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, err, ok, type Invoker } from "@vf/shared";
import type { JsonValue } from "@vf/shared/json/index";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsApiHandler } = await import("@vf/channels/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const VALID_ULID = "01J00000000000000000000001";

const validChannelDto = {
  id: VALID_ULID,
  name: "Space",
  language: "en",
  nicheSeed: "probes",
  status: "draft" as const,
  bibleStatus: "none" as const,
  youtubeLinked: false,
  createdAt: 1000,
  timestamp: 1000,
};

const validBible = {
  niche: "Space disasters",
  angle: "Forensic mission breakdowns",
  audience: "Curious adults",
  tone: "Calm and suspenseful",
  artStyle: {
    name: "Retro Space Oil",
    description: "Painterly deep space",
    basePrompt: "cinematic retro oil painting",
    negativePrompt: "watermark, text",
    palette: ["#0b132b", "#e0fbfc"],
    aspectRatio: "16:9" as const,
  },
  motifs: [{ name: "Signal wave", description: "Fading radio arc", promptSnippet: "glowing radio wave" }],
  narrator: { voiceId: "onyx", style: "measured", pace: "normal" as const },
  hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
  titleRules: ["Under 70 chars"],
  thumbnailRules: ["Max 5 words"],
  bannedTopics: ["conspiracies"],
  length: { minMinutes: 8, maxMinutes: 12 },
};

const validModelSettingDto = {
  step: "bible" as const,
  provider: "mock" as const,
  model: "mock",
  params: {},
  source: "channel" as const,
  timestamp: 1000,
};

// Build a mock API Gateway HTTP API v2 event
function makeEvent(
  method: string,
  path: string,
  opts: { body?: JsonValue; claims?: Record<string, string | number | boolean | string[]>; query?: Record<string, string> } = {},
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    queryStringParameters: opts.query,
    headers: { "content-type": "application/json" },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    isBase64Encoded: false,
    requestContext: {
      accountId: "123456789012",
      apiId: "api-1",
      domainName: "example.com",
      domainPrefix: "api",
      http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
      requestId: "req-1",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: "19/Dec/2026:12:00:00 +0000",
      timeEpoch: 1797681600000,
      authorizer: opts.claims
        ? {
            jwt: {
              claims: opts.claims as Record<string, string | number | boolean | string[]>,
              scopes: [],
            },
          }
        : (undefined as never),
    },
  };
}

const adminClaims = { sub: "owner-1", "cognito:groups": ["ADMIN"] };

describe("channels API layer", () => {
  it("returns 200 on public GET /health without invoking application", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok(null) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");
    const res = await handler(makeEvent("GET", "/health"));
    assert.equal(res.statusCode, 200);
    assert.equal(called, false);
  });

  it("returns 401 when unauthenticated and 403 when not ADMIN", async () => {
    const invoker: Invoker = { async call() { return ok([]) as never; } };
    const handler = createChannelsApiHandler(invoker, "dev");
    assert.equal((await handler(makeEvent("GET", "/channels"))).statusCode, 401);
    assert.equal(
      (await handler(makeEvent("GET", "/channels", { claims: { sub: "u2", "cognito:groups": ["USER"] } }))).statusCode,
      403,
    );
  });

  it("rejects POST /channels with extra field or invalid language with 400 and field-level error", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok(validChannelDto) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    const extraRes = await handler(
      makeEvent("POST", "/channels", {
        claims: adminClaims,
        body: { name: "Space", nicheSeed: "probes", unexpectedField: "nope" },
      }),
    );
    assert.equal(extraRes.statusCode, 400);
    assert.match(extraRes.body ?? "", /unexpectedField|Unrecognized/i);
    assert.equal(called, false);

    const langRes = await handler(
      makeEvent("POST", "/channels", {
        claims: adminClaims,
        body: { name: "Space", nicheSeed: "probes", language: "invalid-lang-123" },
      }),
    );
    assert.equal(langRes.statusCode, 400);
    assert.match(langRes.body ?? "", /language/i);
    assert.equal(called, false);
  });

  it("returns 502 Upstream if GET /channels/{id} leaks owner or lastEditor", async () => {
    const invokerOwner: Invoker = {
      async call() {
        return ok({ ...validChannelDto, owner: "secret-owner" }) as never;
      },
    };
    const resOwner = await createChannelsApiHandler(invokerOwner, "dev")(
      makeEvent("GET", `/channels/${VALID_ULID}`, { claims: adminClaims }),
    );
    assert.equal(resOwner.statusCode, 502);
    assert.doesNotMatch(resOwner.body ?? "", /secret-owner/);

    const invokerEditor: Invoker = {
      async call() {
        return ok({ ...validChannelDto, lastEditor: "api" }) as never;
      },
    };
    const resEditor = await createChannelsApiHandler(invokerEditor, "dev")(
      makeEvent("GET", `/channels/${VALID_ULID}`, { claims: adminClaims }),
    );
    assert.equal(resEditor.statusCode, 502);
  });

  it("handles POST /channels (201/409) and GET /channels (200)", async () => {
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channels.command.create") {
          const p = payload as { name: string };
          if (p.name === "Dup") return err("AlreadyExists", "Channel name already exists");
          return ok({ ...validChannelDto, name: p.name }) as never;
        }
        return ok([validChannelDto]) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    const created = await handler(makeEvent("POST", "/channels", { claims: adminClaims, body: { name: "Space", nicheSeed: "probes" } }));
    assert.equal(created.statusCode, 201);

    const dup = await handler(makeEvent("POST", "/channels", { claims: adminClaims, body: { name: "Dup", nicheSeed: "probes" } }));
    assert.equal(dup.statusCode, 409);

    const listed = await handler(makeEvent("GET", "/channels", { claims: adminClaims }));
    assert.equal(listed.statusCode, 200);
  });

  it("handles GET /channels/{id}, bible routes, and model routes", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "channels.query.models") return ok([validModelSettingDto]) as never;
        if (op === "channels.command.setModel") return ok(validModelSettingDto) as never;
        if (op === "channels.query.listModels") return ok([{ id: "mock" }]) as never;
        return ok(validChannelDto) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", `/channels/${VALID_ULID}`, { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", `/channels/${VALID_ULID}/bible/generate`, { claims: adminClaims, body: { hint: "dark" } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("POST", `/channels/${VALID_ULID}/bible/comment`, { claims: adminClaims, body: { text: "shorter", timestamp: 1 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("PUT", `/channels/${VALID_ULID}/bible`, { claims: adminClaims, body: { bible: validBible, timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", `/channels/${VALID_ULID}/bible/approve`, { claims: adminClaims, body: { timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("PUT", `/channels/${VALID_ULID}/models/bible`, { claims: adminClaims, body: { provider: "mock", model: "mock" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", `/channels/${VALID_ULID}/models`, { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/models", { claims: adminClaims, query: { output: "text" } }))).statusCode, 200);

    assert.deepEqual(ops, [
      "channels.query.get",
      "channels.command.generateBible",
      "channels.command.reviseBible",
      "channels.command.editBible",
      "channels.command.approveBible",
      "channels.command.setModel",
      "channels.query.models",
      "channels.query.listModels",
    ]);
  });

  it("forwards EventBridge async job events to application", async () => {
    let forwardedOp = "";
    const invoker: Invoker = {
      async call(_target, op) {
        forwardedOp = op;
        return ok({ done: true }) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");
    const event = {
      source: "vf.channels",
      "detail-type": "channels.job.requested",
      detail: {
        op: "channels.job.generateBible",
        payload: { id: "c1" },
        ctx: { requestId: "r1", ownerId: "owner-1", stage: "dev" },
      },
    };
    const okRes = await handler(event as object as APIGatewayProxyEventV2WithJWTAuthorizer);
    assert.equal(okRes.statusCode, 200);
    assert.equal(forwardedOp, "channels.job.generateBible");

    // Failing job must reject (throw) so Lambda async retry and DLQ trigger
    const failingInvoker: Invoker = {
      async call() {
        return err("Upstream", "LLM down");
      },
    };
    const failingHandler = createChannelsApiHandler(failingInvoker, "dev");
    await assert.rejects(
      () => failingHandler(event as object as APIGatewayProxyEventV2WithJWTAuthorizer),
      /Upstream: LLM down/,
    );
  });

  it("rejects disallowed job op, wrong source, and mismatched stage with 400 and sanitizes ctx", async () => {
    let called = false;
    let capturedCtx: object | undefined;
    const invoker: Invoker = {
      async call(_target, _op, _payload, ctx) {
        called = true;
        capturedCtx = ctx;
        return ok({ done: true }) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    // Disallowed op (command instead of job)
    const badOp = await handler({
      source: "vf.channels",
      "detail-type": "channels.job.requested",
      detail: {
        op: "channels.command.approveBible",
        payload: { id: VALID_ULID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev" },
      },
    });
    assert.equal(badOp.statusCode, 400);
    assert.equal(called, false);

    // Wrong source
    const badSrc = await handler({
      source: "vf.pitches",
      "detail-type": "channels.job.requested",
      detail: {
        op: "channels.job.generateBible",
        payload: { id: VALID_ULID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev" },
      },
    });
    assert.equal(badSrc.statusCode, 400);
    assert.equal(called, false);

    // Stage mismatch (live envelope sent to dev handler)
    const badStage = await handler({
      source: "vf.channels",
      "detail-type": "channels.job.requested",
      detail: {
        op: "channels.job.generateBible",
        payload: { id: VALID_ULID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "live" },
      },
    });
    assert.equal(badStage.statusCode, 400);
    assert.equal(called, false);

    // Valid envelope strips extra keys from ctx
    const good = await handler({
      source: "vf.channels",
      "detail-type": "channels.job.requested",
      detail: {
        op: "channels.job.generateBible",
        payload: { id: VALID_ULID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev", injectedAdmin: true },
      },
    });
    assert.equal(good.statusCode, 200);
    assert.equal(called, true);
    assert.deepEqual(Object.keys(capturedCtx ?? {}).sort(), ["ownerId", "requestId", "stage"]);
  });

  it("rejects invalid path ids, array or oversized bodies, and body id spoofing", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok(validChannelDto) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    // Non-ULID / guard-key path id rejected with 400
    assert.equal((await handler(makeEvent("GET", "/channels/name%23foo", { claims: adminClaims }))).statusCode, 400);
    assert.equal((await handler(makeEvent("POST", "/channels/not-a-ulid/bible/generate", { claims: adminClaims, body: {} }))).statusCode, 400);

    // Array body and >64 KiB body rejected with 400
    assert.equal((await handler(makeEvent("POST", "/channels", { claims: adminClaims, body: [] }))).statusCode, 400);
    const bigEvent = makeEvent("POST", "/channels", { claims: adminClaims });
    bigEvent.body = JSON.stringify({ name: "A", nicheSeed: "x".repeat(70_000) });
    assert.equal((await handler(bigEvent)).statusCode, 400);

    // Spoofed id in body cannot override path id (strict DTO rejects extra id with 400)
    assert.equal(
      (await handler(makeEvent("POST", `/channels/${VALID_ULID}/bible/generate`, { claims: adminClaims, body: { id: "01J00000000000000000000099" } }))).statusCode,
      400,
    );

    assert.equal(called, false);
  });
});

describe("channel lifecycle routes", () => {
  function recording(calls: Array<{ op: string; payload: object }>): Invoker {
    return {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as object });
        return ok(op === "channels.query.list" ? [] : validChannelDto) as never;
      },
    };
  }

  it("routes PATCH and the status actions to their commands", async () => {
    const calls: Array<{ op: string; payload: object }> = [];
    const handler = createChannelsApiHandler(recording(calls), "dev");
    const patch = await handler(
      makeEvent("PATCH", `/channels/${VALID_ULID}`, { claims: adminClaims, body: { name: " New ", defaultArtStyleId: null, timestamp: 5 } }),
    );
    assert.equal(patch.statusCode, 200);
    for (const action of ["pause", "resume", "archive", "unarchive"]) {
      const res = await handler(makeEvent("POST", `/channels/${VALID_ULID}/${action}`, { claims: adminClaims, body: { timestamp: 5 } }));
      assert.equal(res.statusCode, 200, action);
    }
    assert.deepEqual(calls.map((c) => c.op), [
      "channels.command.update",
      "channels.command.pause",
      "channels.command.resume",
      "channels.command.archive",
      "channels.command.unarchive",
    ]);
    assert.deepEqual(calls[0]!.payload, { id: VALID_ULID, name: "New", defaultArtStyleId: null, timestamp: 5 });
    assert.deepEqual(calls[1]!.payload, { id: VALID_ULID, timestamp: 5 });
  });

  it("rejects a PATCH with nothing to change, unknown fields or no timestamp", async () => {
    const calls: Array<{ op: string; payload: object }> = [];
    const handler = createChannelsApiHandler(recording(calls), "dev");
    for (const body of [{ timestamp: 5 }, { name: "x", status: "active", timestamp: 5 }, { name: "x" }]) {
      const res = await handler(makeEvent("PATCH", `/channels/${VALID_ULID}`, { claims: adminClaims, body }));
      assert.equal(res.statusCode, 400);
    }
    assert.equal(calls.length, 0);
  });

  it("passes ?archived=true to the list query", async () => {
    const calls: Array<{ op: string; payload: object }> = [];
    const handler = createChannelsApiHandler(recording(calls), "dev");
    await handler(makeEvent("GET", "/channels", { claims: adminClaims, query: { archived: "true" } }));
    await handler(makeEvent("GET", "/channels", { claims: adminClaims }));
    assert.deepEqual(calls.map((c) => c.payload), [{ archived: true }, { archived: false }]);
  });
});

describe("art style routes", () => {
  const style = { id: VALID_ULID, name: "Woodcut", basePrompt: "bold", createdAt: 1, timestamp: 1 };

  it("routes create, list, update and delete", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "channels.query.artStyles") return ok([style]) as never;
        return ok(op === "channels.command.deleteArtStyle" ? { deleted: true } : style) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");
    const claims = adminClaims;
    assert.equal((await handler(makeEvent("POST", "/art-styles", { claims, body: { name: "Woodcut", basePrompt: "bold" } }))).statusCode, 201);
    assert.equal((await handler(makeEvent("GET", "/art-styles", { claims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("PATCH", `/art-styles/${VALID_ULID}`, { claims, body: { name: "Ink", timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("DELETE", `/art-styles/${VALID_ULID}`, { claims }))).statusCode, 200);
    assert.deepEqual(calls, [
      "channels.command.createArtStyle",
      "channels.query.artStyles",
      "channels.command.updateArtStyle",
      "channels.command.deleteArtStyle",
    ]);
    assert.equal((await handler(makeEvent("POST", "/art-styles", { claims, body: { name: "x" } }))).statusCode, 400);
    assert.equal((await handler(makeEvent("PATCH", `/art-styles/${VALID_ULID}`, { claims, body: { timestamp: 1 } }))).statusCode, 400);
  });
});

describe("prompt routes", () => {
  const claims = adminClaims;
  const prompt = { key: "chapter", template: "Mine", defaultTemplate: "Built in", custom: true, previous: "Before", version: 2, timestamp: 5 };

  function recorded() {
    const calls: Array<{ op: string; payload: object }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as object });
        if (op === "channels.query.prompts") return ok([prompt, { key: "chat", template: "Built in", defaultTemplate: "Built in", custom: false }]) as never;
        return ok(prompt) as never;
      },
    };
    return { calls, handler: createChannelsApiHandler(invoker, "dev") };
  }

  it("lists, saves and resets a prompt", async () => {
    const { calls, handler } = recorded();
    const listed = await handler(makeEvent("GET", "/prompts", { claims }));
    assert.equal(listed.statusCode, 200);
    assert.deepEqual((JSON.parse(listed.body ?? "") as { data: object[] }).data[0], prompt);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "  Mine\n" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "Mine", timestamp: 5 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("DELETE", "/prompts/chapter", { claims }))).statusCode, 200);
    assert.deepEqual(calls, [
      { op: "channels.query.prompts", payload: {} },
      { op: "channels.command.savePrompt", payload: { key: "chapter", template: "Mine" } },
      { op: "channels.command.savePrompt", payload: { key: "chapter", template: "Mine", timestamp: 5 } },
      { op: "channels.command.resetPrompt", payload: { key: "chapter" } },
    ]);
  });

  it("answers 400 to an empty, too long or malformed template and accepts 8000 chars", async () => {
    const { calls, handler } = recorded();
    for (const body of [{}, { template: "" }, { template: " \n " }, { template: "x".repeat(8001) }, { template: 1 }, { template: "x", key: "chat" }, { template: "x", timestamp: "5" }]) {
      assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: body as JsonValue }))).statusCode, 400);
    }
    assert.equal(calls.length, 0);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "x".repeat(8000) } }))).statusCode, 200);
  });

  it("answers 404 to an unknown key", async () => {
    const { calls, handler } = recorded();
    for (const key of ["script", "thumbnail", "constructor", "Chapter"]) {
      assert.equal((await handler(makeEvent("PUT", `/prompts/${key}`, { claims, body: { template: "x" } }))).statusCode, 404, key);
      assert.equal((await handler(makeEvent("DELETE", `/prompts/${key}`, { claims }))).statusCode, 404, key);
    }
    assert.equal(calls.length, 0);
  });

  it("needs a login and never exposes storage fields", async () => {
    assert.equal((await recorded().handler(makeEvent("GET", "/prompts"))).statusCode, 401);
    const leaky: Invoker = { async call() { return ok([{ ...prompt, owner: "secret-owner" }]) as never; } };
    const res = await createChannelsApiHandler(leaky, "dev")(makeEvent("GET", "/prompts", { claims }));
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(res.body ?? "", /secret-owner/);
  });
});
