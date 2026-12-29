// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, err, ok, type Invoker, type JsonValue, type LayerResponse } from "@vf/shared";

// DTO contracts under test
import {
  VideoDtoSchema,
  VideoTableSchema,
} from "@vf/videos/domain/videos.contract";
import { RenderJobTableSchema } from "@vf/render/domain/render.contract";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createProductionApiHandler } = await import("@vf/videos/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const VALID_VIDEO_ID = "01J00000000000000000000001";
const VALID_CHANNEL_ID = "01J00000000000000000000002";
const VALID_PITCH_ID = "01J00000000000000000000003";

const validVideoDto = {
  id: VALID_VIDEO_ID,
  channelId: VALID_CHANNEL_ID,
  pitchId: VALID_PITCH_ID,
  status: "awaiting_approval" as const,
  attempt: 1,
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  reviewComments: [],
  createdAt: 1000,
  timestamp: 1000,
};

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
        if (op === "videos.query.list") return ok({ items: [validVideoDto] }) as never;
        if (
          op === "videos.query.get" ||
          op === "videos.command.approve" ||
          op === "videos.command.requestChanges" ||
          op === "videos.command.reject" ||
          op === "videos.command.markPublished"
        ) {
          return ok(validVideoDto) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    const handler = createProductionApiHandler(invoker, "dev");

    assert.equal((await handler(makeEvent("GET", "/videos", { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", `/videos/${VALID_VIDEO_ID}`, { claims: adminClaims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("POST", `/videos/${VALID_VIDEO_ID}/retry`, { claims: adminClaims }))).statusCode, 202);
    assert.equal(
      (await handler(makeEvent("POST", `/videos/${VALID_VIDEO_ID}/approve`, { claims: adminClaims, body: { timestamp: 1000 } }))).statusCode,
      200,
    );
    assert.equal(
      (await handler(makeEvent("POST", `/videos/${VALID_VIDEO_ID}/changes`, { claims: adminClaims, body: { text: "brighter thumb", scope: "thumbnail", timestamp: 1000 } }))).statusCode,
      202,
    );
    assert.equal(
      (await handler(makeEvent("POST", `/videos/${VALID_VIDEO_ID}/reject`, { claims: adminClaims, body: { timestamp: 1000, reason: "off topic" } }))).statusCode,
      200,
    );
    assert.equal(
      (await handler(makeEvent("POST", `/videos/${VALID_VIDEO_ID}/mark-published`, { claims: adminClaims, body: { youtubeVideoId: "dQw4w9WgXcQ", timestamp: 1000 } }))).statusCode,
      200,
    );
    assert.equal((await handler(makeEvent("GET", "/costs", { claims: adminClaims }))).statusCode, 200);

    await handler({
      source: "vf.pitches",
      "detail-type": "pitch.approved",
      detail: { channelId: VALID_CHANNEL_ID, pitchId: VALID_PITCH_ID, revision: 1, ownerId: "owner-1" },
    });

    await handler({
      op: "videos.step.loadContext",
      payload: { channelId: VALID_CHANNEL_ID, videoId: VALID_PITCH_ID, pitchId: VALID_PITCH_ID },
      ctx: { requestId: "r1", ownerId: "owner-1", stage: "dev" },
    });

    assert.deepEqual(ops, [
      "videos.query.list",
      "videos.query.get",
      "videos.command.retry",
      "videos.command.approve",
      "videos.command.requestChanges",
      "videos.command.reject",
      "videos.command.markPublished",
      "videos.query.costs",
      "videos.command.startBuild",
      "videos.step.loadContext",
    ]);
  });

  it("rejects invalid inbound DTO payloads with 400", async () => {
    const invoker: Invoker = {
      async call() {
        return ok(validVideoDto) as never;
      },
    };
    const handler = createProductionApiHandler(invoker, "dev");

    // Invalid resumeFrom on retry
    const badRetry = await handler(
      makeEvent("POST", `/videos/${VALID_VIDEO_ID}/retry`, { claims: adminClaims, body: { resumeFrom: "bogus" } }),
    );
    assert.equal(badRetry.statusCode, 400);

    // Invalid scope or missing timestamp on changes
    const badChanges = await handler(
      makeEvent("POST", `/videos/${VALID_VIDEO_ID}/changes`, { claims: adminClaims, body: { text: "x", scope: "audio" } }),
    );
    assert.equal(badChanges.statusCode, 400);

    // Missing timestamp on approve
    const badApprove = await handler(
      makeEvent("POST", `/videos/${VALID_VIDEO_ID}/approve`, { claims: adminClaims, body: {} }),
    );
    assert.equal(badApprove.statusCode, 400);

    // Overlong reason on reject
    const badReject = await handler(
      makeEvent("POST", `/videos/${VALID_VIDEO_ID}/reject`, { claims: adminClaims, body: { timestamp: 1000, reason: "x".repeat(2001) } }),
    );
    assert.equal(badReject.statusCode, 400);

    // Missing youtubeVideoId on mark-published
    const badPublish = await handler(
      makeEvent("POST", `/videos/${VALID_VIDEO_ID}/mark-published`, { claims: adminClaims, body: { timestamp: 1000 } }),
    );
    assert.equal(badPublish.statusCode, 400);

    // Malformed JSON
    const badJsonEvent = makeEvent("POST", `/videos/${VALID_VIDEO_ID}/approve`, { claims: adminClaims });
    badJsonEvent.body = "{not-json";
    assert.equal((await handler(badJsonEvent)).statusCode, 400);
  });

  it("rejects leaked internal fields on outbound VideoDtoSchema.strict()", async () => {
    const leakedOwner = { ...validVideoDto, owner: "owner-1" };
    assert.equal(VideoDtoSchema.safeParse(leakedOwner).success, false);

    const leakedCosts = { ...validVideoDto, costs: { script: 0.02 } };
    assert.equal(VideoDtoSchema.safeParse(leakedCosts).success, false);

    const leakedArn = { ...validVideoDto, executionArn: "arn:aws:states:exec-1" };
    assert.equal(VideoDtoSchema.safeParse(leakedArn).success, false);

    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "videos.query.get") {
          return ok(leakedOwner) as never;
        }
        return ok({ ok: true }) as never;
      },
    };
    const handler = createProductionApiHandler(invoker, "dev");
    const res = await handler(makeEvent("GET", `/videos/${VALID_VIDEO_ID}`, { claims: adminClaims }));
    assert.equal(res.statusCode, 502);
  });

  it("rejects a bad costs range and a bad list limit with 400", async () => {
    const invoker: Invoker = { async call() { return ok({ items: [] }) as never; } };
    const handler = createProductionApiHandler(invoker, "dev");
    const bad = (path: string, q: Record<string, string>) => {
      const ev = makeEvent("GET", path, { claims: adminClaims });
      ev.queryStringParameters = q;
      return handler(ev);
    };
    assert.equal((await bad("/costs", { from: "abc" })).statusCode, 400);
    assert.equal((await bad("/videos", { limit: "0" })).statusCode, 400);
    assert.equal((await bad("/videos", { limit: "101" })).statusCode, 400);
  });

  it("declares VideoTableSchema and RenderJobTableSchema with expected keys", () => {
    assert.equal(VideoTableSchema.logicalName, "Video");
    assert.equal(VideoTableSchema.hashKey, "channelId");
    assert.equal(VideoTableSchema.rangeKey, "id");
    assert.equal(RenderJobTableSchema.logicalName, "RenderJob");
    assert.equal(RenderJobTableSchema.hashKey, "id");
  });
});

describe("pitch.approved trigger and job envelope (H5 T11/T10)", () => {
  const goodDetail = { channelId: VALID_CHANNEL_ID, pitchId: VALID_PITCH_ID, revision: 1, ownerId: "owner-1" };

  function recorder(result: LayerResponse<JsonValue>) {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        ops.push(op);
        return result as never;
      },
    };
    return { ops, handler: createProductionApiHandler(invoker, "dev") };
  }

  it("ignores events from another source or with malformed ids", async () => {
    const { ops, handler } = recorder(ok({}));
    const wrongSource = await handler({ source: "evil", "detail-type": "pitch.approved", detail: goodDetail });
    const badId = await handler({ source: "vf.pitches", "detail-type": "pitch.approved", detail: { ...goodDetail, pitchId: "../x" } });
    const noOwner = await handler({ source: "vf.pitches", "detail-type": "pitch.approved", detail: { ...goodDetail, ownerId: undefined } });
    assert.equal((wrongSource as { statusCode: number }).statusCode, 400);
    assert.equal((badId as { statusCode: number }).statusCode, 400);
    assert.equal((noOwner as { statusCode: number }).statusCode, 400);
    assert.deepEqual(ops, []);
  });

  it("throws on a transient failure so EventBridge retries and the DLQ applies", async () => {
    const { handler } = recorder(err("Upstream", "boom"));
    await assert.rejects(() => handler({ source: "vf.pitches", "detail-type": "pitch.approved", detail: goodDetail }));
  });

  it("does not retry a pitch that is not approved", async () => {
    const { handler } = recorder(err("Conflict", "Pitch is not approved"));
    const res = await handler({ source: "vf.pitches", "detail-type": "pitch.approved", detail: goodDetail });
    assert.equal((res as { statusCode: number }).statusCode, 200);
  });

  it("runs an allowed production job and rejects other ops", async () => {
    const { ops, handler } = recorder(ok({ revised: true }));
    const job = (op: string): never => ({
      source: "vf.videos",
      "detail-type": "videos.job.requested",
      detail: { op, payload: { channelId: VALID_CHANNEL_ID, videoId: VALID_PITCH_ID, scope: "metadata" }, ctx: { requestId: "r", ownerId: "owner-1", stage: "dev" } },
    }) as never;
    const ok1 = await handler(job("videos.job.reviseMetadata"));
    const archive = await handler(job("videos.job.archive"));
    const bad = await handler(job("videos.command.approve"));
    assert.equal((archive as { statusCode: number }).statusCode, 200);
    assert.equal((ok1 as { statusCode: number }).statusCode, 200);
    assert.equal((bad as { statusCode: number }).statusCode, 400);
    assert.deepEqual(ops, ["videos.job.reviseMetadata", "videos.job.archive"]);
  });
});

describe("production API input validation (H5 T13)", () => {
  const invoker: Invoker = {
    async call() {
      return ok(validVideoDto) as never;
    },
  };
  const handler = createProductionApiHandler(invoker, "dev");
  const post = (path: string, body: object) =>
    handler(makeEvent("POST", path, { claims: adminClaims, body })) as Promise<{ statusCode: number }>;

  it("rejects a malformed path id", async () => {
    const res = await post("/videos/not-a-ulid/approve", { timestamp: 1 });
    assert.equal(res.statusCode, 400);
  });

  it("accepts an archive request, and passes on a Conflict", async () => {
    const reply = (res: LayerResponse<object>) => {
      const ops: string[] = [];
      const api = createProductionApiHandler({ async call(_t, op) { ops.push(op); return res as never; } }, "dev");
      const send = (id: string) => api(makeEvent("POST", `/videos/${id}/archive`, { claims: adminClaims })) as Promise<{ statusCode: number }>;
      return { ops, send };
    };
    const accepted = reply(ok({ accepted: true }));
    assert.equal((await accepted.send(VALID_VIDEO_ID)).statusCode, 202);
    assert.deepEqual(accepted.ops, ["videos.command.archive"]);
    assert.equal((await accepted.send("not-a-ulid")).statusCode, 400);
    assert.equal((await reply(err("Conflict", "no render")).send(VALID_VIDEO_ID)).statusCode, 409);
    assert.equal((await reply(ok({ accepted: true, uri: "x" })).send(VALID_VIDEO_ID)).statusCode >= 500, true);
  });

  it("validates youtubeVideoId and the reason length", async () => {
    const base = `/videos/${VALID_VIDEO_ID}`;
    assert.equal((await post(`${base}/mark-published`, { youtubeVideoId: "abc", timestamp: 1 })).statusCode, 400);
    assert.equal((await post(`${base}/mark-published`, { youtubeVideoId: "abcdefghijk!", timestamp: 1 })).statusCode, 400);
    assert.equal((await post(`${base}/mark-published`, { youtubeVideoId: "dQw4w9WgXcQ", timestamp: 1 })).statusCode, 200);
    assert.equal((await post(`${base}/reject`, { timestamp: 1, reason: "x".repeat(501) })).statusCode, 400);
  });

  it("rejects a body id and an unknown list status", async () => {
    assert.equal((await post(`/videos/${VALID_VIDEO_ID}/approve`, { timestamp: 1, id: "other" })).statusCode, 400);
    const list = await handler(makeEvent("GET", "/videos", { claims: adminClaims, query: { status: "bogus" } }));
    assert.equal((list as { statusCode: number }).statusCode, 400);
  });
});

describe("script routes", () => {
  const scriptDto = {
    videoId: VALID_VIDEO_ID, status: "awaiting_script_approval", timestamp: 1000, editable: true, chapters: [{ title: "One" }],
    scenes: [{ no: 1, chapter: 1, speech: "Words.", overlayText: "", visual: "image", picture: "a door", visualPrompt: "ink, a door", pause: false, estSeconds: 8 }],
  };
  function setup(reply: LayerResponse<object>) {
    const calls: Array<{ op: string; payload: JsonValue }> = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        calls.push({ op, payload: payload as JsonValue });
        return reply as never;
      },
    };
    const handler = createProductionApiHandler(invoker, "dev");
    const send = async (method: string, path = "", body?: object) =>
      (await handler(makeEvent(method, `/videos/${VALID_VIDEO_ID}/script${path}`, { claims: adminClaims, ...(body ? { body } : {}) }))).statusCode;
    return { calls, send };
  }
  const scene = { no: 1, speech: "Words.", picture: "a door", overlayText: "", pause: true };

  it("reads and saves the script, and starts an approval or a rewrite", async () => {
    const script = setup(ok(scriptDto));
    assert.equal(await script.send("GET"), 200);
    assert.equal(await script.send("PUT", "", { scenes: [scene], timestamp: 1000 }), 200);
    const start = setup(ok({ started: true }));
    assert.equal(await start.send("POST", "/approve", { timestamp: 1000 }), 202);
    assert.equal(await start.send("POST", "/rewrite", { comment: "darker", timestamp: 1000 }), 202);
    assert.deepEqual([...script.calls, ...start.calls].map((c) => c.op), [
      "videos.query.script", "videos.command.saveScript", "videos.command.approveScript", "videos.command.rewriteScript",
    ]);
  });

  it("answers 400 to a bad body and 409 to a conflict", async () => {
    const { calls, send } = setup(ok(scriptDto));
    for (const scenes of [[], Array.from({ length: 121 }, () => scene), [{ ...scene, speech: " " }], [{ ...scene, visualPrompt: "x" }]]) {
      assert.equal(await send("PUT", "", { scenes, timestamp: 1000 }), 400);
    }
    assert.equal(await send("PUT", "", { scenes: [scene] }), 400);
    assert.equal(await send("POST", "/approve", {}), 400);
    assert.equal(await send("POST", "/rewrite", { comment: " ", timestamp: 1000 }), 400);
    assert.equal(calls.length, 0);
    const conflict = setup(err("Conflict", "moved on"));
    assert.equal(await conflict.send("POST", "/approve", { timestamp: 1 }), 409);
  });

  it("accepts the longest script, which is larger than the default body limit", async () => {
    const { send } = setup(ok(scriptDto));
    const scenes = Array.from({ length: 120 }, (_, i) => ({ no: i + 1, speech: "word ".repeat(40), picture: "p".repeat(600) }));
    assert.equal(await send("PUT", "", { scenes, timestamp: 1000 }), 200);
  });
});

describe("video chat and rerender routes", () => {
  const MESSAGE_ID = "01J00000000000000000000004";
  const base = `/videos/${VALID_VIDEO_ID}`;
  const message = { id: MESSAGE_ID, role: "owner", target: "script", text: "Hi", createdAt: 1 };
  const send = async (method: string, path: string, reply: LayerResponse<object>, body?: object) => {
    const calls: Array<{ op: string; payload: JsonValue }> = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        calls.push({ op, payload: payload as JsonValue });
        return reply as never;
      },
    };
    const res = await createProductionApiHandler(invoker, "dev")(makeEvent(method, `${base}${path}`, { claims: adminClaims, ...(body ? { body } : {}) }));
    return { status: res.statusCode, calls };
  };

  it("forwards each route to its operation", async () => {
    const id = VALID_VIDEO_ID;
    assert.deepEqual(await send("GET", "/chat", ok({ items: [message], pending: false })), { status: 200, calls: [{ op: "videos.query.getChat", payload: { id } }] });
    assert.deepEqual(await send("POST", "/chat", ok(message), { text: " Hi ", target: "script" }), {
      status: 202, calls: [{ op: "videos.command.sendChat", payload: { text: "Hi", target: "script", id } }],
    });
    for (const [action, pending, status] of [["apply", false, 200], ["apply", true, 202], ["undo", false, 200]] as const) {
      assert.deepEqual(await send("POST", `/chat/${MESSAGE_ID}/${action}`, ok({ message, pending })), {
        status, calls: [{ op: `videos.command.${action}Chat`, payload: { id, messageId: MESSAGE_ID } }],
      });
    }
    assert.deepEqual(await send("POST", "/rerender", ok({ started: true }), { timestamp: 1000 }), {
      status: 202, calls: [{ op: "videos.command.rerender", payload: { id, timestamp: 1000 } }],
    });
  });

  it("rejects bad input and passes conflicts on", async () => {
    for (const body of [{ text: "Hi" }, { text: "Hi", target: "pitch" }, { text: " ", target: "video" }]) {
      assert.deepEqual(await send("POST", "/chat", ok(message), body), { status: 400, calls: [] });
    }
    assert.equal((await send("POST", "/chat/bad/apply", ok({}))).status, 400);
    assert.equal((await send("POST", "/rerender", ok({}), {})).status, 400);
    assert.equal((await send("POST", `/chat/${MESSAGE_ID}/undo`, err("Conflict", "changed"))).status, 409);
  });

  it("forwards the chat jobs", async () => {
    const ops: string[] = [];
    const handler = createProductionApiHandler({ async call(_t, op) { ops.push(op); return ok({}) as never; } }, "dev");
    for (const op of ["videos.job.chat", "videos.job.chatThumbnail"]) {
      await handler({ source: "vf.videos", "detail-type": "videos.job.requested", detail: { op, payload: { id: VALID_VIDEO_ID }, ctx: { requestId: "r1", ownerId: "o1", stage: "dev" } } } as never);
    }
    assert.deepEqual(ops, ["videos.job.chat", "videos.job.chatThumbnail"]);
  });
});
