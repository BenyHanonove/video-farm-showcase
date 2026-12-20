// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, ok, type Invoker } from "@vf/shared";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createInsightsApiHandler } = await import("@vf/insights/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

function makeEvent(
  method: string,
  path: string,
  opts: { claims?: Record<string, string | number | boolean | string[]>; query?: Record<string, string> } = {},
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    queryStringParameters: opts.query,
    headers: {},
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

describe("insights API layer", () => {
  it("keeps GET /youtube/oauth/callback public and protects other routes", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "insights.command.completeLink") return ok({ linked: true }) as never;
        return ok([]) as never;
      },
    };
    const handler = createInsightsApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", "/insights/summary"))).statusCode, 401);
    assert.equal((await handler(makeEvent("GET", "/insights/summary", { claims: { sub: "u2", "cognito:groups": ["USER"] } }))).statusCode, 403);

    const cb = await handler(makeEvent("GET", "/youtube/oauth/callback", { query: { code: "c", state: "s" } }));
    assert.equal(cb.statusCode, 200);
  });

  it("routes all insights endpoints", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "insights.query.channelMetrics" || op === "insights.query.videoMetrics") {
          return ok([]) as never;
        }
        if (op === "insights.query.summary") {
          return ok({ channels: {}, leaderboard: [] }) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    const handler = createInsightsApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("POST", "/channels/c1/youtube/link", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("DELETE", "/channels/c1/youtube/link", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", "/channels/c1/youtube/sync", { claims: adminClaims }))).statusCode, 202);
    assert.equal((await handler(makeEvent("GET", "/channels/c1/metrics", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/videos/v1/metrics", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims }))).statusCode, 200);

    assert.deepEqual(ops, [
      "insights.command.startLink",
      "insights.command.unlink",
      "insights.command.syncNow",
      "insights.query.channelMetrics",
      "insights.query.videoMetrics",
      "insights.query.summary",
    ]);
  });

  it("rejects malformed from/to dates, invalid days, and invalid channelIds with 400", async () => {
    const invoker: Invoker = {
      async call() {
        throw new Error("Should not invoke application on invalid query");
      },
    };
    const handler = createInsightsApiHandler(invoker, "dev");

    assert.equal(
      (await handler(makeEvent("GET", "/channels/c1/metrics", { claims: adminClaims, query: { from: "2026/12/01" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/videos/v1/metrics", { claims: adminClaims, query: { to: "not-a-date" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "0" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "-5" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "366" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { channelIds: "c1,,c2" } }))).statusCode,
      400,
    );
  });

  it("returns 502 when outbound video metrics leak storage-only channelVideo key", async () => {
    const invoker: Invoker = {
      async call() {
        return ok([
          {
            channelVideo: "c1#v1",
            channelId: "c1",
            videoId: "v1",
            date: "2026-12-19",
            views: 100,
            averageViewDurationSec: 120,
            averageViewPercentage: 50,
            likes: 10,
            comments: 2,
            impressions: 500,
            impressionsCtr: 0.05,
            estimatedRevenueUsd: null,
          },
        ]) as never;
      },
    };
    const handler = createInsightsApiHandler(invoker, "dev");

    const res = await handler(makeEvent("GET", "/videos/v1/metrics", { claims: adminClaims }));
    assert.equal(res.statusCode, 502);
  });
});
