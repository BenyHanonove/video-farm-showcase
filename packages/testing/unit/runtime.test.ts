// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts and runtime helpers under test
import {
  createLayerHandler,
  LambdaInvoker,
  createLayerClients,
  parseClaims,
  RolesGuard,
  toHttpResponse,
  UserRole,
  layerErrorToHttp,
} from "@vf/runtime";
import { ok, err, type RequestContext } from "@vf/shared";
import type { JsonValue } from "@vf/shared/json/index";

// Shared test request context
const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "user-1",
  stage: "dev",
};

// Build a mock API Gateway HTTP API v2 event with optional JWT claims
function makeJwtEvent(claims?: Record<string, string | number | boolean | string[]>): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: "GET /channels",
    rawPath: "/channels",
    rawQueryString: "",
    headers: {},
    isBase64Encoded: false,
    requestContext: {
      accountId: "123456789012",
      apiId: "api-1",
      domainName: "example.com",
      domainPrefix: "api",
      http: {
        method: "GET",
        path: "/channels",
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "test",
      },
      requestId: "req-1",
      routeKey: "GET /channels",
      stage: "$default",
      time: "19/Dec/2026:12:00:00 +0000",
      timeEpoch: 1797681600000,
      authorizer: claims
        ? {
            jwt: {
              claims: claims as Record<string, string | number | boolean | string[]>,
              scopes: [],
            },
          }
        : (undefined as never),
    },
  };
}

describe("createLayerHandler", () => {
  it("dispatches valid op and returns LayerResponse", async () => {
    const handler = createLayerHandler({
      "channels.query.ping": async (payload: JsonValue | object | undefined) => ok({ echo: payload }),
    });
    const res = await handler({ op: "channels.query.ping", payload: { hi: 1 }, ctx });
    assert.deepEqual(res, { ok: true, data: { echo: { hi: 1 } } });
  });

  it("returns Validation error for unknown op", async () => {
    const handler = createLayerHandler({});
    const res = await handler({ op: "unknown.op", payload: {}, ctx });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
    }
  });

  it("rejects inherited op names", async () => {
    const handler = createLayerHandler({ ping: async () => ok(1) });
    for (const op of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"]) {
      const res = await handler({ op, payload: {}, ctx });
      assert.equal(res.ok, false, `expected Validation error for inherited op "${op}"`);
      if (!res.ok) {
        assert.equal(res.error.type, "Validation");
      }
    }
  });

  it("returns Validation error for malformed request", async () => {
    const handler = createLayerHandler({});
    const res = await handler({ invalid: true });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
    }
  });

  it("logs and rethrows unexpected errors", async () => {
    const handler = createLayerHandler({
      "channels.boom": async () => {
        throw new Error("unexpected");
      },
    });
    const origWrite = process.stderr.write.bind(process.stderr);
    let logged = "";
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      logged += chunk.toString();
      return true;
    }) as typeof process.stderr.write;

    try {
      await assert.rejects(() => handler({ op: "channels.boom", payload: {}, ctx }), /unexpected/);
      assert.match(logged, /unexpected/);
    } finally {
      process.stderr.write = origWrite;
    }
  });
});

describe("LambdaInvoker", () => {
  it("invokes target ARN and parses LayerResponse", async () => {
    const invoker = new LambdaInvoker(
      {
        send: async () => ({
          Payload: new TextEncoder().encode(JSON.stringify(ok({ id: "c1" }))),
        }),
      },
      { infrastructure: "arn:aws:lambda:eu-west-1:123:function:infra" },
    );
    const clients = createLayerClients(invoker, ctx);
    const res = await clients.infra.call<{ id: string }>("channelRepo.get", { id: "c1" });
    assert.deepEqual(res, { ok: true, data: { id: "c1" } });
  });

  it("retries once on throttling", async () => {
    let attempts = 0;
    const invoker = new LambdaInvoker(
      {
        send: async () => {
          attempts += 1;
          if (attempts === 1) {
            const e = new Error("Rate exceeded");
            e.name = "TooManyRequestsException";
            throw e;
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ retried: true }))),
          };
        },
      },
      { domain: "arn:aws:lambda:eu-west-1:123:function:domain" },
    );
    const res = await invoker.call<{ retried: boolean }>("domain", "cost.compute", {}, ctx);
    assert.equal(attempts, 2);
    assert.deepEqual(res, { ok: true, data: { retried: true } });
  });

  it("maps FunctionError to Upstream error", async () => {
    const invoker = new LambdaInvoker(
      {
        send: async () => ({
          FunctionError: "Unhandled",
          Payload: new TextEncoder().encode(JSON.stringify({ errorMessage: "crash" })),
        }),
      },
      { infrastructure: "arn:aws:lambda:eu-west-1:123:function:infra" },
    );
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (() => true) as typeof process.stderr.write;
    try {
      const res = await invoker.call("infrastructure", "channelRepo.put", {}, ctx);
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.error.type, "Upstream");
    } finally {
      process.stderr.write = origWrite;
    }
  });

  it("returns Upstream when target ARN is not configured", async () => {
    const invoker = new LambdaInvoker({ send: async () => ({}) }, {});
    const res = await invoker.call("application", "channels.query.list", {}, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Upstream");
  });
});

describe("parseClaims and RolesGuard", () => {
  it("parses claims with array or string cognito:groups", () => {
    const c1 = parseClaims(makeJwtEvent({ sub: "sub-1", email: "a@b.com", "cognito:groups": ["ADMIN"] }));
    assert.deepEqual(c1, { ownerId: "sub-1", email: "a@b.com", groups: ["ADMIN"] });

    const c2 = parseClaims(makeJwtEvent({ sub: "sub-2", "cognito:groups": "[ADMIN]" }));
    assert.deepEqual(c2, { ownerId: "sub-2", email: undefined, groups: ["ADMIN"] });

    assert.equal(parseClaims(makeJwtEvent(undefined)), null);
  });

  it("enforces 401 and 403 in RolesGuard", () => {
    const guard = RolesGuard([UserRole.Admin]);

    const unauth = guard(makeJwtEvent(undefined));
    assert.equal(unauth.ok, false);
    if (!unauth.ok) assert.equal(unauth.response.statusCode, 401);

    const forbidden = guard(makeJwtEvent({ sub: "sub-3", "cognito:groups": ["USER"] }));
    assert.equal(forbidden.ok, false);
    if (!forbidden.ok) assert.equal(forbidden.response.statusCode, 403);

    const allowed = guard(makeJwtEvent({ sub: "sub-1", "cognito:groups": ["ADMIN"] }));
    assert.equal(allowed.ok, true);
    if (allowed.ok) assert.equal(allowed.claims.ownerId, "sub-1");
  });

  it("rejects ID tokens and parses space- and comma-separated bracketed groups", () => {
    assert.equal(
      parseClaims(makeJwtEvent({ sub: "sub-1", token_use: "id", "cognito:groups": ["ADMIN"] })),
      null,
    );

    const spaceBracket = parseClaims(
      makeJwtEvent({ sub: "sub-2", token_use: "access", "cognito:groups": "[ADMIN USER]" }),
    );
    assert.deepEqual(spaceBracket, { ownerId: "sub-2", email: undefined, groups: ["ADMIN", "USER"] });

    const jsonBracket = parseClaims(
      makeJwtEvent({ sub: "sub-3", "cognito:groups": '["ADMIN","USER"]' }),
    );
    assert.deepEqual(jsonBracket?.groups, ["ADMIN", "USER"]);

    const commaRaw = parseClaims(
      makeJwtEvent({ sub: "sub-4", "cognito:groups": "ADMIN,USER" }),
    );
    assert.deepEqual(commaRaw?.groups, ["ADMIN", "USER"]);

    const guard = RolesGuard([UserRole.Admin]);
    const idTokenRes = guard(
      makeJwtEvent({ sub: "sub-1", token_use: "id", "cognito:groups": ["ADMIN"] }),
    );
    assert.equal(idTokenRes.ok, false);
    if (!idTokenRes.ok) assert.equal(idTokenRes.response.statusCode, 401);

    const accessTokenRes = guard(
      makeJwtEvent({ sub: "sub-1", token_use: "access", "cognito:groups": "[ADMIN]" }),
    );
    assert.equal(accessTokenRes.ok, true);
  });
});

describe("http-response helpers", () => {
  it("formats { message, data } responses and maps DomainErrorType", () => {
    const res = toHttpResponse(201, "Created", { id: "1" });
    assert.equal(res.statusCode, 201);
    assert.deepEqual(JSON.parse(res.body as string), { message: "Created", data: { id: "1" } });

    const errRes = layerErrorToHttp(err("Conflict", "Stale timestamp"));
    assert.equal(errRes.statusCode, 409);
    assert.deepEqual(JSON.parse(errRes.body as string), { message: "Stale timestamp", data: null });
  });
});
