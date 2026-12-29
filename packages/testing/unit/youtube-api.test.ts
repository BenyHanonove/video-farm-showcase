// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, ok, type Invoker, type RequestContext } from "@vf/shared";

// YouTube application commands/queries for end-to-end API wiring tests
import { completeLinkCommand } from "@vf/youtube/application/commands/link/link.complete";
import { getSummaryQuery } from "@vf/youtube/application/queries/summary/summary.get";
import { summarizeInsights } from "@vf/youtube/domain/metrics.domain";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createYoutubeApiHandler } = await import("@vf/youtube/api/index").finally(() => {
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

describe("youtube API layer", () => {
  it("keeps GET /youtube/health and GET /youtube/oauth/callback public and protects other routes", async () => {
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "youtube.command.completeLink") return ok({ linked: true }) as never;
        return ok([]) as never;
      },
    };
    const handler = createYoutubeApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", "/youtube/health"))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/insights/summary"))).statusCode, 401);
    assert.equal((await handler(makeEvent("GET", "/youtube/links"))).statusCode, 401);
    assert.equal((await handler(makeEvent("GET", "/insights/summary", { claims: { sub: "u2", "cognito:groups": ["USER"] } }))).statusCode, 403);

    const cb = await handler(makeEvent("GET", "/youtube/oauth/callback", { query: { code: "c", state: "s" } }));
    assert.equal(cb.statusCode, 200);
  });

  it("routes all youtube endpoints", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        ops.push(op);
        if (op === "youtube.query.links") {
          return ok({ items: [{ channelId: "01J123456789ABCDEFGHJKMNPQ", linkedAt: 1700000000000 }] }) as never;
        }
        if (op === "youtube.query.channelMetrics" || op === "youtube.query.videoMetrics") {
          return ok([]) as never;
        }
        if (op === "youtube.query.summary") {
          return ok({ channels: {}, leaderboard: [] }) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    const handler = createYoutubeApiHandler(invoker, "dev");

    const prevApiUrl = process.env[EnvKey.ApiUrl];
    process.env[EnvKey.ApiUrl] = "https://shared.example.com";
    try {
      assert.equal((await handler(makeEvent("GET", "/youtube/links", { claims: adminClaims }))).statusCode, 200);
      assert.equal((await handler(makeEvent("POST", "/channels/c1/youtube/link", { claims: adminClaims }))).statusCode, 200);
      assert.equal((await handler(makeEvent("DELETE", "/channels/c1/youtube/link", { claims: adminClaims }))).statusCode, 200);
      assert.equal((await handler(makeEvent("POST", "/channels/c1/youtube/sync", { claims: adminClaims }))).statusCode, 202);
      assert.equal((await handler(makeEvent("GET", "/channels/c1/metrics", { claims: adminClaims }))).statusCode, 200);
      assert.equal((await handler(makeEvent("GET", "/videos/v1/metrics", { claims: adminClaims }))).statusCode, 200);
      assert.equal((await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims }))).statusCode, 200);
    } finally {
      if (prevApiUrl === undefined) delete process.env[EnvKey.ApiUrl];
      else process.env[EnvKey.ApiUrl] = prevApiUrl;
    }

    assert.deepEqual(ops, [
      "youtube.query.links",
      "youtube.command.startLink",
      "youtube.command.unlink",
      "youtube.command.syncNow",
      "youtube.query.channelMetrics",
      "youtube.query.videoMetrics",
      "youtube.query.summary",
    ]);
  });

  it("GET /youtube/links returns { items: { channelId, linkedAt }[] } for the caller only", async () => {
    const channelId = "01J123456789ABCDEFGHJKMNPQ";
    let capturedOwner: string | undefined;
    const invoker: Invoker = {
      async call(_target, op, _payload, ctx) {
        if (op === "youtube.query.links") {
          capturedOwner = ctx.ownerId;
          return ok({ items: [{ channelId, linkedAt: 1700000000000 }] }) as never;
        }
        throw new Error(`Unexpected op: ${op}`);
      },
    };
    const handler = createYoutubeApiHandler(invoker, "dev");

    const res = await handler(makeEvent("GET", "/youtube/links", { claims: adminClaims }));
    assert.equal(res.statusCode, 200);
    assert.equal(capturedOwner, "owner-1");
    const body = JSON.parse(res.body ?? "{}") as { data: { items: Array<{ channelId: string; linkedAt: number }> } };
    assert.deepEqual(body.data, { items: [{ channelId, linkedAt: 1700000000000 }] });
  });

  it("rejects malformed from/to dates, invalid days, and invalid channelIds with 400", async () => {
    const invoker: Invoker = {
      async call() {
        throw new Error("Should not invoke application on invalid query");
      },
    };
    const handler = createYoutubeApiHandler(invoker, "dev");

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
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "1e9" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "abc" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "1.5" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { channelIds: "c1,,c2" } }))).statusCode,
      400,
    );
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { channelIds: "not-a-ulid" } }))).statusCode,
      400,
    );
    const fiftyOneUlids = Array.from({ length: 51 }, () => "01J123456789ABCDEFGHJKMNPQ").join(",");
    assert.equal(
      (await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { channelIds: fiftyOneUlids } }))).statusCode,
      400,
    );
  });

  it("POST /channels/:id/youtube/link uses the shared API URL from API_URL for redirectUri", async () => {
    let capturedPayload: object | undefined;
    const invoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "youtube.command.startLink") {
          capturedPayload = payload as object;
          return ok({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=s" }) as never;
        }
        return ok({}) as never;
      },
    };
    const handler = createYoutubeApiHandler(invoker, "dev");

    const prevApiUrl = process.env[EnvKey.ApiUrl];
    process.env[EnvKey.ApiUrl] = "https://shared-api.eu-west-1.amazonaws.com/";
    try {
      const res = await handler(makeEvent("POST", "/channels/01J123456789ABCDEFGHJKMNPQ/youtube/link", { claims: adminClaims }));
      assert.equal(res.statusCode, 200);
      assert.deepEqual(capturedPayload, {
        channelId: "01J123456789ABCDEFGHJKMNPQ",
        redirectUri: "https://shared-api.eu-west-1.amazonaws.com/youtube/oauth/callback",
      });
    } finally {
      if (prevApiUrl === undefined) delete process.env[EnvKey.ApiUrl];
      else process.env[EnvKey.ApiUrl] = prevApiUrl;
    }
  });

  it("OAuth callback does not use oauth-callback sentinel and runs application with stored ownerId", async () => {
    let apiPassedOwner: string | undefined;
    let publishCtx: RequestContext | undefined;

    const appInvoker: Invoker = {
      async call(_target, op, _payload, ctx) {
        if (op === "oauth.consumeState") {
          return ok({
            ownerId: "owner-stored-42",
            channelId: "01J123456789ABCDEFGHJKMNPQ",
            codeVerifier: "verifier-abc",
            source: "fixture",
          }) as never;
        }
        if (op === "events.publish") {
          publishCtx = ctx;
          return ok({ published: true }) as never;
        }
        throw new Error(`Unexpected op: ${op}`);
      },
    };

    const apiInvoker: Invoker = {
      async call(_target, op, payload, ctx) {
        if (op === "youtube.command.completeLink") {
          apiPassedOwner = ctx.ownerId;
          return completeLinkCommand(appInvoker, payload as { code?: string; state?: string }, ctx) as never;
        }
        throw new Error(`Unexpected api op: ${op}`);
      },
    };

    const handler = createYoutubeApiHandler(apiInvoker, "dev");
    const res = await handler(makeEvent("GET", "/youtube/oauth/callback", { query: { code: "code-1", state: "state-1" } }));
    assert.equal(res.statusCode, 200);
    assert.notEqual(apiPassedOwner, "oauth-callback");
    assert.equal(publishCtx?.ownerId, "owner-stored-42");
  });

  it("GET /insights/summary without channelIds defaults to the owner's linked channels", async () => {
    const channelId = "01J123456789ABCDEFGHJKMNPQ";
    const appInvoker: Invoker = {
      async call(_target, op, payload) {
        if (op === "youtube.listLinks") {
          return ok([{ channelId, linkedAt: 1700000000000 }]) as never;
        }
        if (op === "metrics.listAll") {
          const p = payload as { channelIds: string[] };
          assert.deepEqual(p.channelIds, [channelId]);
          return ok({
            channelRows: [
              {
                channelId,
                date: "2026-12-19",
                views: 420,
                estimatedMinutesWatched: 1680,
                subscribersGained: 14,
                subscribersLost: 2,
                impressions: 5200,
                impressionsCtr: 0.062,
                estimatedRevenueUsd: 6.4,
              },
            ],
            videoRows: [],
          }) as never;
        }
        if (op === "youtube.summarize") {
          return ok(summarizeInsights(payload as never)) as never;
        }
        throw new Error(`Unexpected op: ${op}`);
      },
    };

    const apiInvoker: Invoker = {
      async call(_target, op, payload, ctx) {
        if (op === "youtube.query.summary") {
          return getSummaryQuery(appInvoker, payload as { days?: number; channelIds?: string[] }, ctx) as never;
        }
        throw new Error(`Unexpected api op: ${op}`);
      },
    };

    const handler = createYoutubeApiHandler(apiInvoker, "dev");
    const res = await handler(makeEvent("GET", "/insights/summary", { claims: adminClaims, query: { days: "28" } }));
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body ?? "{}") as { data: { channels: Record<string, { views: number }> } };
    assert.equal(body.data.channels[channelId]?.views, 420);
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
    const handler = createYoutubeApiHandler(invoker, "dev");

    const res = await handler(makeEvent("GET", "/videos/v1/metrics", { claims: adminClaims }));
    assert.equal(res.statusCode, 502);
  });
});
