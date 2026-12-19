// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { err, ok, type Invoker } from "@vf/shared";

// API route handler under test
import { createChannelsApiHandler } from "@vf/channels/api/routes";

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
        ? {
            jwt: {
              claims: opts.claims as Record<string, string | number | boolean | string[]>,
              scopes: [],
            },
          }
        : (undefined as unknown as APIGatewayProxyEventV2WithJWTAuthorizer["requestContext"]["authorizer"]),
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

  it("handles POST /channels (201/409) and GET /channels (200)", async () => {
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "channels.command.create") {
          const p = payload as { name: string };
          if (p.name === "Dup") return err("AlreadyExists", "Channel name already exists");
          return ok({ id: "01J1", name: p.name }) as never;
        }
        return ok([{ id: "01J1", name: "Space" }]) as never;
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
        return ok({ ok: true }) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", "/channels/c1", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/channels/c1/bible/generate", { claims: adminClaims, body: { hint: "dark" } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("POST", "/channels/c1/bible/comment", { claims: adminClaims, body: { text: "shorter", timestamp: 1 } }))).statusCode, 202);
    assert.equal((await handler(makeEvent("PUT", "/channels/c1/bible", { claims: adminClaims, body: { bible: {}, timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/channels/c1/bible/approve", { claims: adminClaims, body: { timestamp: 1 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("PUT", "/channels/c1/models/bible", { claims: adminClaims, body: { provider: "mock", model: "mock" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/channels/c1/models", { claims: adminClaims }))).statusCode, 200);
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
    await handler(event as unknown as APIGatewayProxyEventV2WithJWTAuthorizer);
    assert.equal(forwardedOp, "channels.job.generateBible");
  });
});
