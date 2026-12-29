// Node built-in test runner and assertions
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// External AWS SDK clients, replaced by fakes in this file
import { LambdaClient } from "@aws-sdk/client-lambda";
import { S3Client } from "@aws-sdk/client-s3";

// Shared contracts and layer helpers
import {
  EnvKey,
  err,
  ok,
  PitchContractSchema,
  SERVICE_CALLS,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Provider fakes, runtime clients faked in this file and the permissions boundary
import { createProviders, type ProviderBundle } from "@vf/providers";
import { callService, serviceFunctionName, type DynamoReadClient, type LambdaSendClient } from "@vf/runtime";
import { buildServiceBoundary } from "@vf/scripts/bootstrapCi/src/serviceBoundary.utils";

// Calls to other services under test
import * as aiOps from "@vf/pitches/infrastructure/ai/ai.ops";
import { fetchOpenRouterKey, resolvePitchStep } from "@vf/pitches/infrastructure/ai/upstream.ops";
import { getOwnedChannel } from "@vf/pitches/infrastructure/channel/channel.ops";
import { getOwnedStyle } from "@vf/pitches/infrastructure/style/style.ops";

// Load the composition roots with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const [{ createPitchesInternalHandler }, { handler: infrastructure }] = await Promise.all([
  import("@vf/pitches/internal/internal.handler"),
  import("@vf/pitches/infrastructure/index"),
]).finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const PITCH_ID = "01J00000000000000000000001";
const CHANNEL_ID = "01J00000000000000000000002";
const OTHER_ID = "01J00000000000000000000003";
const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

const content = {
  title: "The Last Signal",
  status: "approved",
  brief: { hook: "h", story: "s", angle: "a", ending: "e" },
  summary: "sum",
  productionPrompt: "prompt",
  targetMinutes: 9,
  maxSecondsPerImage: 8,
  research: { origin: "owner", notes: "n", facts: [] },
  thumbText: "11 DAYS",
  source: "owner",
};
const THUMB_KEY = `pitches/${CHANNEL_ID}/${PITCH_ID}/concept-r1.png`;
const record: JsonObject = {
  ...content,
  owner: "owner-1",
  channelId: CHANNEL_ID,
  id: PITCH_ID,
  statusCreatedAt: "approved#1000",
  conceptThumbKey: THUMB_KEY,
  revision: 1,
  revisions: [],
  createdAt: 1000,
  timestamp: 2000,
  lastEditor: "api",
};

// Presigning is local, so a client with made-up credentials is enough
const s3 = new S3Client({ region: "eu-west-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });

function internal(items: JsonObject[] = [record]) {
  const client = {
    async send(cmd: object) {
      const { Key } = (cmd as { input: { Key: { channelId: string; id: string } } }).input;
      return { Item: items.find((i) => i.channelId === Key.channelId && i.id === Key.id) };
    },
  } as object as DynamoReadClient;
  const handler = createPitchesInternalHandler({ client, s3, table: "pitches", bucket: "pictures" });
  return async (op: string, payload: JsonValue, ownerId = "owner-1") =>
    (await handler({ op, payload, ctx: { ...ctx, ownerId } })) as LayerResponse<object>;
}

interface Sent {
  fn: string;
  op: string;
  payload: JsonValue;
  ownerId: string;
}
// Another service's function answering through the given callback
function service(answer: (request: Sent) => Promise<object> | object) {
  const sent: Sent[] = [];
  const client = {
    async send(cmd: { input: { FunctionName: string; Payload: Uint8Array } }) {
      const { op, payload, ctx: caller } = JSON.parse(new TextDecoder().decode(cmd.input.Payload));
      const request = { fn: cmd.input.FunctionName, op, payload, ownerId: caller.ownerId };
      sent.push(request);
      return { Payload: new TextEncoder().encode(JSON.stringify(await answer(request))) };
    },
  } as object as LambdaSendClient;
  return { client, sent };
}

describe("pitch.get for other services", () => {
  const request = { channelId: CHANNEL_ID, pitchId: PITCH_ID };

  it("returns exactly the contract, with a picture link that is valid 15 minutes", async () => {
    const res = await internal()("pitch.get", request);
    assert.ok(res.ok);
    const { thumbnailUrl, ...rest } = PitchContractSchema.parse(res.data);
    assert.deepEqual(rest, content);
    const url = new URL(thumbnailUrl!);
    assert.ok(url.host.startsWith("pictures."));
    assert.equal(url.pathname, `/${THUMB_KEY}`);
    assert.equal(url.searchParams.get("X-Amz-Expires"), "900");
    assert.equal(url.searchParams.get("x-id"), "GetObject");
  });

  it("leaves out what an unfinished pitch does not have", async () => {
    const { owner, channelId, id, statusCreatedAt, revision, revisions, createdAt, timestamp, lastEditor } = record;
    const bare = { owner, channelId, id, statusCreatedAt, revision, revisions, createdAt, timestamp, lastEditor, status: "generating" } as JsonObject;
    assert.deepEqual(await internal([bare])("pitch.get", request), ok({ status: "generating" }));
  });

  it("is NotFound for another owner, channel or pitch, and Validation for a bad request", async () => {
    const call = internal();
    const missing = [
      await call("pitch.get", request, "owner-2"),
      await call("pitch.get", { ...request, channelId: OTHER_ID }),
      await call("pitch.get", { ...request, pitchId: OTHER_ID }),
    ];
    for (const res of missing) assert.equal(!res.ok && res.error.type, "NotFound");
    for (const payload of [{ pitchId: PITCH_ID }, { ...request, pitchId: "x" }, { ...request, ownerId: "owner-1" }, null]) {
      const bad = await call("pitch.get", payload);
      assert.equal(!bad.ok && bad.error.type, "Validation");
    }
  });

  it("answers a service client, and offers no other op", async () => {
    const call = internal();
    const lambda = service((r) => call(r.op, r.payload, r.ownerId));
    const res = await callService(lambda.client, { owner: "pitches", fn: "internal", stage: "dev" }, "pitch.get", request, ctx, PitchContractSchema);
    assert.equal(res.ok && res.data.title, "The Last Signal");
    for (const op of ["pitchRepo.getById", "pitchRepo.update", "pitches.query.get"]) assert.equal((await call(op, request)).ok, false, op);
  });
});

describe("calls from pitches to other services", () => {
  const model = { provider: "openrouter", model: "vendor/text", params: { temperature: 1 }, fallbackModel: "vendor/spare" };

  it("no longer reads the tables of other services", () => {
    assert.equal("readChannelUpstream" in aiOps, false);
    assert.equal("resolveModelUpstream" in aiOps, false);
  });

  it("asks channels for the channel and styles for the art style", async () => {
    const channel = { id: CHANNEL_ID, name: "C", language: "en", status: "active", bibleStatus: "approved", artStyleId: STYLE_ID };
    const style = { id: STYLE_ID, name: "Ink", basePrompt: "ink", palette: [], aspectRatio: "16:9" };
    const lambda = service((r) => ok(r.op === "channel.get" ? channel : style));
    assert.deepEqual(await getOwnedChannel(lambda.client, "dev", CHANNEL_ID, ctx), ok(channel));
    assert.deepEqual(await getOwnedStyle(lambda.client, "dev", STYLE_ID, ctx), ok(style));
    assert.deepEqual(lambda.sent, [
      { fn: "vf-dev-channels-internal", op: "channel.get", payload: { id: CHANNEL_ID }, ownerId: "owner-1" },
      { fn: "vf-dev-styles-internal", op: "style.get", payload: { id: STYLE_ID }, ownerId: "owner-1" },
    ]);
  });

  it("asks ai for the model of a step, and for the owner's prompt only when there is one to use", async () => {
    const lambda = service(() => ok({ model, prompt: "MINE" }));
    const text = { channelId: CHANNEL_ID, step: "revision", promptKey: "chat" } as const;
    assert.deepEqual(await resolvePitchStep(lambda.client, "dev", text, ctx), ok({ setting: model, instructions: "MINE" }));
    const image = { channelId: CHANNEL_ID, step: "image" } as const;
    assert.deepEqual(await resolvePitchStep(service(() => ok({ model })).client, "dev", image, ctx), ok({ setting: model }));
    assert.deepEqual(lambda.sent, [{ fn: "vf-dev-ai-internal", op: "ai.resolve", payload: text, ownerId: "owner-1" }]);
  });

  it("fails without a model and passes on the error of the ai service", async () => {
    const input = { channelId: CHANNEL_ID, step: "pitch", promptKey: "pitch" } as const;
    const none = await resolvePitchStep(service(() => ok({ model: null })).client, "dev", input, ctx);
    assert.equal(!none.ok && none.error.type, "Validation");
    const failure = err("Validation", "Model is disabled");
    assert.deepEqual(await resolvePitchStep(service(() => failure).client, "dev", input, ctx), failure);
  });

  it("asks account for the key on every paid call and never for a mock model", async () => {
    const lambda = service(() => ok({ apiKey: "owner-value" }));
    const keys: Array<string | undefined> = [];
    const factory = (_provider: string, apiKey?: string): ProviderBundle => {
      keys.push(apiKey);
      return createProviders("mock");
    };
    const key = () => fetchOpenRouterKey(lambda.client, "dev", ctx);
    const pictures = { send: async () => ({}) } as object as S3Client;
    const runs = (provider: "mock" | "openrouter") => {
      const setting = { provider, model: "m", params: {} };
      return [
        () => aiOps.aiGeneratePitches({ bible: {}, existingTopics: [], count: 1, setting }, key, factory),
        () => aiOps.aiRevisePitch({ title: "t", brief: content.brief, comment: "c", setting }, key, factory),
        () => aiOps.aiChatPitch({ state: "s", fields: [], messages: [], setting }, key, factory),
        () => aiOps.aiGenerateConceptThumb(pictures, "b", { channelId: CHANNEL_ID, pitchId: PITCH_ID, hook: "h", setting }, key, factory),
      ];
    };
    for (const run of runs("mock")) await run();
    assert.equal(lambda.sent.length, 0);
    for (const run of runs("openrouter")) await run();
    assert.deepEqual(keys, [...Array(4).fill(undefined), ...Array(4).fill("owner-value")]);
    assert.deepEqual(lambda.sent.map((s) => [s.fn, s.op, s.ownerId]), Array(4).fill(["vf-dev-account-openrouterkey", "secret.openRouterKey", "owner-1"]));
  });
});

// The deployed handler with faked Lambda, S3 and fetch
describe("pitches infrastructure Lambda", () => {
  const calls: Array<{ model: string; auth: string }> = [];
  const lambda = service((r) => (r.op === "secret.openRouterKey" ? ok({ apiKey: `${r.ownerId}-value` }) : err("NotFound", r.op)));

  before(() => {
    mock.method(LambdaClient.prototype, "send", lambda.client.send);
    mock.method(S3Client.prototype, "send", async () => ({}));
    mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string };
      calls.push({ model: body.model, auth: new Headers(init.headers).get("authorization") ?? "" });
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: { cost: 0.01 } }), {
        headers: { "content-type": "application/json" },
      });
    });
  });
  after(() => mock.restoreAll());
  beforeEach(() => {
    calls.length = 0;
    lambda.sent.length = 0;
  });
  const run = async (op: string, payload: JsonObject, ownerId: string) =>
    (await infrastructure({ op, payload, ctx: { ...ctx, ownerId } })) as LayerResponse<object>;

  it("reads the channel, the style and the model by invoke for the calling user", async () => {
    const cases: Array<[string, JsonObject, string]> = [
      ["channelRead.get", { id: CHANNEL_ID }, "channel.get"],
      ["styleRead.get", { id: STYLE_ID }, "style.get"],
      ["aiRead.resolveStep", { channelId: CHANNEL_ID, step: "image" }, "ai.resolve"],
    ];
    for (const [op, payload, asked] of cases) assert.deepEqual(await run(op, payload, "user-a"), err("NotFound", asked));
    assert.deepEqual(lambda.sent.map((s) => [s.op, s.ownerId]), cases.map(([, , asked]) => [asked, "user-a"]));
  });

  it("pays every AI call with the key of the calling user", async () => {
    const setting = { provider: "openrouter", model: "vendor/m", params: {} };
    const cases: Array<[string, JsonObject]> = [
      ["ai.generatePitches", { bible: {}, existingTopics: [], count: 1, setting }],
      ["ai.revisePitch", { title: "t", brief: {}, comment: "c", setting }],
      ["ai.chatPitch", { state: "s", fields: [], messages: [], setting }],
      ["ai.generateConceptThumb", { channelId: CHANNEL_ID, pitchId: PITCH_ID, hook: "h", setting }],
    ];
    for (const [i, [op, payload]] of cases.entries()) {
      calls.length = 0;
      await run(op, payload, `user-${i}`);
      assert.deepEqual(calls[0], { model: "vendor/m", auth: `Bearer user-${i}-value` }, op);
    }
  });
});

describe("pitches wiring", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), "services/pitches", path), "utf8").replace(/\s+/g, " ");
  const grants = (src: string) =>
    src.match(/actions: \[[^\]]*\], resources: \[[^\]]*\]/g)?.map((s) => s.replace(/, \]/g, "]"));

  it("pitches-internal only reads pitches and their pictures", () => {
    const src = read("infra/internal.infrastructure.ts");
    assert.match(src, /new sst\.aws\.Function\("PitchesInternal", \{ handler: "internal\/internal\.handler\.handler"/);
    assert.deepEqual(grants(src), [
      'actions: ["dynamodb:GetItem"], resources: [pitchTable.arn]',
      'actions: ["s3:GetObject"], resources: [$interpolate`${bucket.arn}/pitches/*`]',
    ]);
  });

  it("the infrastructure Lambda uses only its own tables, its own bucket and four functions", () => {
    const src = read("infra/layers.infrastructure.ts");
    assert.deepEqual(grants(src), [
      'actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"], resources: [tables.pitch.arn, $interpolate`${tables.pitch.arn}/index/*`]',
      'actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"], resources: [tables.chat.arn]',
      'actions: ["s3:PutObject", "s3:GetObject"], resources: [$interpolate`${bucket.arn}/pitches/*`]',
      'actions: ["lambda:InvokeFunction"], resources: [openRouterKeyFnArn, aiInternalArn, stylesInternalArn, channelsInternalArn]',
      'actions: ["lambda:InvokeFunction"], resources: [infraFn.arn, domainFn.arn]',
      'actions: ["lambda:InvokeFunction"], resources: [appFn.arn]',
    ]);
    assert.doesNotMatch(src, /ssm:|vf-secrets/);
    assert.doesNotMatch(read("sst.config.ts"), /\/tables\/|assets\/bucket|channels\//);
  });

  it("the grants are the listed calls, and vf-boundary-pitches allows each on both stages", () => {
    const calls = SERVICE_CALLS.filter((call) => call.callers.includes("pitches"));
    assert.deepEqual(calls.map((c) => `${c.owner}-${c.fn}`), ["account-openrouterkey", "ai-internal", "styles-internal", "channels-internal"]);
    const layers = read("infra/layers.infrastructure.ts");
    const boundary = buildServiceBoundary("111122223333", "eu-west-1", "pitches");
    const invoke = boundary.Statement.find((statement) => statement.Action.includes("lambda:InvokeFunction"));
    for (const call of calls) {
      assert.ok(layers.includes(`serviceFunctionName(stage, "${call.owner}", "${call.fn}")`), call.owner);
      for (const stage of ["dev", "live"] as const) {
        const arn = `arn:aws:lambda:eu-west-1:111122223333:function:${serviceFunctionName(stage, call.owner, call.fn)}`;
        assert.ok(invoke?.Resource?.includes(arn), arn);
      }
    }
  });

  it("its bucket drops pitch pictures after 30 days, old versions too on live", async () => {
    // A computed path keeps the infra files, which need SST globals, out of the root type-check
    const path = join(process.cwd(), "services/pitches/infra/storage.infrastructure.ts");
    const { buildPitchesLifecycle }: { buildPitchesLifecycle: (isLive: boolean) => object[] } = await import(path);
    const pictures = { id: "expire-pitch-concepts", status: "Enabled", filter: { prefix: "pitches/" }, expiration: { days: 30 } };
    const versions = { id: "expire-noncurrent", status: "Enabled", filter: { prefix: "" }, noncurrentVersionExpiration: { noncurrentDays: 30 } };
    assert.deepEqual(buildPitchesLifecycle(false), [pictures]);
    assert.deepEqual(buildPitchesLifecycle(true), [pictures, versions]);
  });

  it("only health is public, and it is not taken for a pitch id", async () => {
    const { pitchesRoutes } = await import("@vf/pitches/api/routes/routes");
    assert.match(read("infra/api.infrastructure.ts"), /publicRoutes: \["GET \/pitches\/health"\]/);
    assert.deepEqual(pitchesRoutes.filter((r) => r.auth === false).map((r) => r.path), ["/pitches/health"]);
    const paths = pitchesRoutes.filter((r) => r.method === "GET").map((r) => r.path);
    assert.ok(paths.indexOf("/pitches/health") < paths.indexOf("/pitches/:id"));
  });
});
