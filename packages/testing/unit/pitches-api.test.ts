// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, err, ok, type Invoker } from "@vf/shared";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createPitchesApiHandler } = await import("@vf/pitches/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const VALID_PITCH_ID = "01J00000000000000000000001";
const VALID_CHANNEL_ID = "01J00000000000000000000002";

const validPitchDto = {
  id: VALID_PITCH_ID,
  channelId: VALID_CHANNEL_ID,
  status: "pending_review" as const,
  revision: 1,
  title: "Why The Galileo Antenna Never Opened Fully",
  revisions: [],
  createdAt: 1000,
  timestamp: 1000,
};

// Build a mock API Gateway HTTP API v2 event
function makeEvent(
  method: string,
  path: string,
  opts: { body?: object | string | number | boolean | null; claims?: Record<string, string | number | boolean | string[]>; query?: Record<string, string> } = {},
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
        ? { jwt: { claims: opts.claims as Record<string, string | number | boolean | string[]>, scopes: [] } }
        : (undefined as never),
    },
  };
}

const adminClaims = { sub: "owner-1", "cognito:groups": ["ADMIN"] };

describe("pitches API layer", () => {
  it("enforces 401/403 on pitch routes", async () => {
    const invoker: Invoker = { async call() { return ok([]) as never; } };
    const handler = createPitchesApiHandler(invoker, "dev");
    assert.equal((await handler(makeEvent("GET", "/pitches"))).statusCode, 401);
    assert.equal((await handler(makeEvent("GET", "/pitches", { claims: { sub: "u2", "cognito:groups": ["USER"] } }))).statusCode, 403);
  });

  it("routes all 7 pitch endpoints and forwards EventBridge job events", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "pitches.query.list") return ok({ items: [validPitchDto] }) as never;
        if (op === "pitches.command.batch") {
          return ok([{ id: VALID_PITCH_ID, action: "approve", ok: true, status: "approved" }]) as never;
        }
        if (
          op === "pitches.query.get" ||
          op === "pitches.command.comment" ||
          op === "pitches.command.approve" ||
          op === "pitches.command.reject"
        ) {
          return ok(validPitchDto) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    const handler = createPitchesApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("POST", `/channels/${VALID_CHANNEL_ID}/pitches/generate`, { claims: adminClaims, body: { count: 3 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("GET", "/pitches", { claims: adminClaims, query: { status: "pending_review" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", `/pitches/${VALID_PITCH_ID}`, { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/comment`, { claims: adminClaims, body: { text: "sharper hook", timestamp: 1 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/approve`, { claims: adminClaims, body: { timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/reject`, { claims: adminClaims, body: { timestamp: 1, reason: "nope" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/pitches/batch", { claims: adminClaims, body: { approve: [VALID_PITCH_ID] } }))).statusCode, 200);

    await handler({
      source: "vf.pitches",
      "detail-type": "pitches.job.requested",
      detail: { op: "pitches.job.generate", payload: { channelId: VALID_CHANNEL_ID }, ctx: { requestId: "r1", ownerId: "o1", stage: "dev" } },
    });

    assert.deepEqual(ops, [
      "pitches.command.generate",
      "pitches.query.list",
      "pitches.query.get",
      "pitches.command.comment",
      "pitches.command.approve",
      "pitches.command.reject",
      "pitches.command.batch",
      "pitches.job.generate",
    ]);
  });

  it("rejects invalid inbound DTOs on batch and comment routes with 400", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok(validPitchDto) as never;
      },
    };
    const handler = createPitchesApiHandler(invoker, "dev");

    // POST /pitches/batch: empty array, duplicate ids, non-ULID id, >20 items
    assert.equal(
      (await handler(makeEvent("POST", "/pitches/batch", { claims: adminClaims, body: { approve: [] } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("POST", "/pitches/batch", { claims: adminClaims, body: { approve: [VALID_PITCH_ID, VALID_PITCH_ID] } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("POST", "/pitches/batch", { claims: adminClaims, body: { approve: ["not-a-ulid"] } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("POST", "/pitches/batch", {
        claims: adminClaims,
        body: { approve: Array.from({ length: 21 }, (_, i) => `01J0000000000000000000${String(i + 1).padStart(4, "0")}`) },
      }))).statusCode,
      400,
    );

    // POST /pitches/{id}/comment: missing timestamp, blank text, extra field
    assert.equal(
      (await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/comment`, { claims: adminClaims, body: { text: "better hook" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/comment`, { claims: adminClaims, body: { text: "   ", timestamp: 1 } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/comment`, { claims: adminClaims, body: { text: "ok", timestamp: 1, extra: true } }))).statusCode,
      400,
    );

    assert.equal(called, false);
  });

  it("rejects leaked storage fields on outbound PitchDto responses with 502", async () => {
    const leakedOwnerInvoker: Invoker = {
      async call(_target, op) {
        if (op === "pitches.query.get") {
          return ok({ ...validPitchDto, owner: "owner-1" }) as never;
        }
        return ok({ items: [{ ...validPitchDto, statusCreatedAt: "pending_review#1000" }] }) as never;
      },
    };
    const handler = createPitchesApiHandler(leakedOwnerInvoker, "dev");

    assert.equal((await handler(makeEvent("GET", `/pitches/${VALID_PITCH_ID}`, { claims: adminClaims }))).statusCode, 502);
    assert.equal((await handler(makeEvent("GET", "/pitches", { claims: adminClaims }))).statusCode, 502);
  });

  it("throws when an async job application call fails so Lambda retries and dead-letters", async () => {
    const failingInvoker: Invoker = {
      async call() {
        return err("Upstream", "model failed");
      },
    };
    const handler = createPitchesApiHandler(failingInvoker, "dev");
    await assert.rejects(
      () =>
        handler({
          source: "vf.pitches",
          "detail-type": "pitches.job.requested",
          detail: {
            op: "pitches.job.generate",
            payload: { channelId: VALID_CHANNEL_ID },
            ctx: { requestId: "r1", ownerId: "o1", stage: "dev" },
          },
        }),
      /Upstream: model failed/,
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
    const handler = createPitchesApiHandler(invoker, "dev");

    const badOp = await handler({
      source: "vf.pitches",
      "detail-type": "pitches.job.requested",
      detail: {
        op: "pitches.command.approve",
        payload: { id: VALID_PITCH_ID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev" },
      },
    });
    assert.equal(badOp.statusCode, 400);
    assert.equal(called, false);

    const badSrc = await handler({
      source: "vf.channels",
      "detail-type": "pitches.job.requested",
      detail: {
        op: "pitches.job.generate",
        payload: { channelId: VALID_CHANNEL_ID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev" },
      },
    });
    assert.equal(badSrc.statusCode, 400);
    assert.equal(called, false);

    const badStage = await handler({
      source: "vf.pitches",
      "detail-type": "pitches.job.requested",
      detail: {
        op: "pitches.job.generate",
        payload: { channelId: VALID_CHANNEL_ID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "live" },
      },
    });
    assert.equal(badStage.statusCode, 400);
    assert.equal(called, false);

    const good = await handler({
      source: "vf.pitches",
      "detail-type": "pitches.job.requested",
      detail: {
        op: "pitches.job.revise",
        payload: { id: VALID_PITCH_ID },
        ctx: { requestId: "r1", ownerId: "o1", stage: "dev", extra: "bad" },
      },
    });
    assert.equal(good.statusCode, 200);
    assert.equal(called, true);
    assert.deepEqual(Object.keys(capturedCtx ?? {}).sort(), ["ownerId", "requestId", "stage"]);
  });

  it("validates path ids, required timestamps, query limits, and body bounds on pitch routes", async () => {
    let called = false;
    const invoker: Invoker = {
      async call() {
        called = true;
        return ok(validPitchDto) as never;
      },
    };
    const handler = createPitchesApiHandler(invoker, "dev");

    // Non-ULID path ids rejected
    assert.equal((await handler(makeEvent("GET", "/pitches/name%23foo", { claims: adminClaims }))).statusCode, 400);
    assert.equal((await handler(makeEvent("POST", "/channels/bad-id/pitches/generate", { claims: adminClaims, body: { count: 1 } }))).statusCode, 400);

    // Missing timestamp on approve/reject rejected with 400 naming timestamp
    const noTs = await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/approve`, { claims: adminClaims, body: {} }));
    assert.equal(noTs.statusCode, 400);
    assert.match(noTs.body ?? "", /timestamp/i);

    // Invalid limits rejected with 400
    for (const badLimit of ["0", "-1", "1e9", "abc", "101"]) {
      assert.equal(
        (await handler(makeEvent("GET", "/pitches", { claims: adminClaims, query: { limit: badLimit } }))).statusCode,
        400,
        `Expected 400 for limit=${badLimit}`,
      );
    }

    // Array body and oversized body rejected with 400
    assert.equal((await handler(makeEvent("POST", `/pitches/${VALID_PITCH_ID}/approve`, { claims: adminClaims, body: [] }))).statusCode, 400);
    const big = makeEvent("POST", `/pitches/${VALID_PITCH_ID}/comment`, { claims: adminClaims });
    big.body = JSON.stringify({ text: "x".repeat(70_000), timestamp: 1 });
    assert.equal((await handler(big)).statusCode, 400);

    assert.equal(called, false);
  });
});
