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
  opts: { body?: unknown; claims?: Record<string, unknown> } = {},
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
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
    assert.deepEqual(JSON.parse(res.body as string), {
      message: "ok",
      data: { status: "ok", stage: "dev" },
    });
  });

  it("returns 401 when unauthenticated and 403 when not ADMIN", async () => {
    const invoker: Invoker = { async call() { return ok([]) as never; } };
    const handler = createChannelsApiHandler(invoker, "dev");

    const r401 = await handler(makeEvent("GET", "/channels"));
    assert.equal(r401.statusCode, 401);

    const r403 = await handler(makeEvent("GET", "/channels", { claims: { sub: "u2", "cognito:groups": ["USER"] } }));
    assert.equal(r403.statusCode, 403);
  });

  it("returns 201 on POST /channels and maps AlreadyExists to 409", async () => {
    const invoker: Invoker = {
      async call(_target, op, payload) {
        assert.equal(op, "channels.command.create");
        const p = payload as { name: string };
        if (p.name === "Dup") return err("AlreadyExists", "Channel name already exists");
        return ok({ id: "01J1", name: p.name }) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");

    const created = await handler(makeEvent("POST", "/channels", { claims: adminClaims, body: { name: "Space", nicheSeed: "probes" } }));
    assert.equal(created.statusCode, 201);
    assert.deepEqual(JSON.parse(created.body as string), {
      message: "Channel created",
      data: { id: "01J1", name: "Space" },
    });

    const dup = await handler(makeEvent("POST", "/channels", { claims: adminClaims, body: { name: "Dup", nicheSeed: "probes" } }));
    assert.equal(dup.statusCode, 409);
  });

  it("returns 200 on GET /channels for ADMIN", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        assert.equal(op, "channels.query.list");
        return ok([{ id: "01J1", name: "Space" }]) as never;
      },
    };
    const handler = createChannelsApiHandler(invoker, "dev");
    const res = await handler(makeEvent("GET", "/channels", { claims: adminClaims }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body as string), {
      message: "Channels retrieved",
      data: [{ id: "01J1", name: "Space" }],
    });
  });
});
