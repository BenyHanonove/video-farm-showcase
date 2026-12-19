// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { ok, type Invoker } from "@vf/shared";

// API route handler under test
import { createProductionApiHandler } from "@vf/production/api/routes";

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

describe("production API layer", () => {
  it("enforces 401/403 on HTTP routes", async () => {
    const invoker: Invoker = { async call() { return ok([]) as never; } };
    const handler = createProductionApiHandler(invoker, "dev");
    assert.equal((await handler(makeEvent("GET", "/videos"))).statusCode, 401);
    assert.equal((await handler(makeEvent("GET", "/videos", { claims: { sub: "u2", "cognito:groups": ["USER"] } }))).statusCode, 403);
  });

  it("handles HTTP routes, EventBridge pitch.approved, and Step Functions task events", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        return ok({ ok: true }) as never;
      },
    };
    const handler = createProductionApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", "/videos", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/videos/v1", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/videos/v1/retry", { claims: adminClaims }))).statusCode, 202);
    assert.equal((await handler(makeEvent("GET", "/costs", { claims: adminClaims }))).statusCode, 200);

    await handler({
      source: "vf.pitches",
      "detail-type": "pitch.approved",
      detail: { channelId: "c1", pitchId: "p1", revision: 1, ownerId: "owner-1" },
    });

    await handler({
      op: "production.step.loadContext",
      payload: { channelId: "c1", videoId: "p1", pitchId: "p1" },
      ctx: { requestId: "r1", ownerId: "owner-1", stage: "dev" },
    });

    assert.deepEqual(ops, [
      "production.query.list",
      "production.query.get",
      "production.command.retry",
      "production.query.costs",
      "production.command.startBuild",
      "production.step.loadContext",
    ]);
  });
});
