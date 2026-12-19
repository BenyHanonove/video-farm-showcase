// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { ok, type Invoker } from "@vf/shared";

// API route handler under test
import { createPitchesApiHandler } from "@vf/pitches/api/routes";

// Build a mock API Gateway HTTP API v2 event
function makeEvent(
  method: string,
  path: string,
  opts: { body?: unknown; claims?: Record<string, unknown>; query?: Record<string, string> } = {},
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
        : (undefined as unknown as APIGatewayProxyEventV2WithJWTAuthorizer["requestContext"]["authorizer"]),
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
        return ok({ ok: true }) as never;
      },
    };
    const handler = createPitchesApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("POST", "/channels/c1/pitches/generate", { claims: adminClaims, body: { count: 3 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("GET", "/pitches", { claims: adminClaims, query: { status: "pending_review" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/pitches/p1", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/pitches/p1/comment", { claims: adminClaims, body: { text: "sharper hook", timestamp: 1 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("POST", "/pitches/p1/approve", { claims: adminClaims, body: { timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/pitches/p1/reject", { claims: adminClaims, body: { timestamp: 1, reason: "nope" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/pitches/batch", { claims: adminClaims, body: { approve: ["p1"] } }))).statusCode, 200);

    await handler({
      source: "vf.pitches",
      "detail-type": "pitches.job.requested",
      detail: { op: "pitches.job.generate", payload: { channelId: "c1" }, ctx: { requestId: "r1", ownerId: "o1", stage: "dev" } },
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
});
