// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Shared contracts and layer helpers
import {
  ChannelContractSchema,
  EnvKey,
  err,
  ok,
  SERVICE_CALLS,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Provider fakes, runtime clients faked in this file and the permissions boundary
import { createProviders, type ProviderBundle } from "@vf/providers";
import { serviceFunctionName, type DynamoReadClient, type LambdaSendClient } from "@vf/runtime";
import { buildServiceBoundary } from "@vf/scripts/bootstrapCi/src/serviceBoundary.utils";

// The callers' own clients, to check both sides agree
import { getOwnedChannel } from "@vf/ai/infrastructure/channel/channel.ops";
import { countChannelsByStyle } from "@vf/styles/infrastructure/channel/channel.ops";

// Calls to other services under test
import { aiGenerateBible } from "@vf/channels/infrastructure/ai/ai.ops";
import { fetchOpenRouterKey, resolveBibleStep } from "@vf/channels/infrastructure/ai/upstream.ops";
import { getOwnedStyle } from "@vf/channels/infrastructure/style/style.ops";

// Load the composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsInternalHandler } = await import("@vf/channels/internal/internal.handler").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const CHANNEL_ID = "01J00000000000000000000001";
const STYLE_ID = "01J00000000000000000000009";
const OTHER_STYLE_ID = "01J00000000000000000000008";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

const bible = {
  niche: "Space",
  angle: "Forensic",
  audience: "Adults",
  tone: "Calm",
  motifs: [],
  narrator: { style: "measured", pace: "normal" },
  hookPatterns: ["h1", "h2", "h3", "h4", "h5"],
  titleRules: [],
  thumbnailRules: [],
  bannedTopics: [],
  length: { minMinutes: 8, maxMinutes: 12 },
};
const record = (n: number, over: JsonObject = {}): JsonObject => ({
  owner: "owner-1",
  id: `01J0000000000000000000000${n}`,
  name: `Channel ${n}`,
  language: "en",
  nicheSeed: "space",
  status: "active",
  bibleStatus: "approved",
  artStyleId: STYLE_ID,
  createdAt: 1000,
  timestamp: 2000,
  lastEditor: "api",
  ...over,
});

// Channel table answering by owner, one item per query page
function table(items: JsonObject[]): DynamoReadClient {
  return {
    async send(cmd: object) {
      const { input } = cmd as {
        input: {
          Key?: { owner: string; id: string };
          ExclusiveStartKey?: { page: number };
          ExpressionAttributeValues?: Record<string, string>;
        };
      };
      if (input.Key) return { Item: items.find((i) => i.owner === input.Key?.owner && i.id === input.Key?.id) };
      const own = items.filter((i) => i.owner === input.ExpressionAttributeValues?.[":owner"]);
      const page = input.ExclusiveStartKey?.page ?? 0;
      return { Items: own.slice(page, page + 1), ...(page + 1 < own.length ? { LastEvaluatedKey: { page: page + 1 } } : {}) };
    },
  } as object as DynamoReadClient;
}

function internal(items: JsonObject[]) {
  const handler = createChannelsInternalHandler({ client: table(items), table: "channels" });
  return async (op: string, payload: JsonValue, ownerId = "owner-1") =>
    (await handler({ op, payload, ctx: { ...ctx, ownerId } })) as LayerResponse<object>;
}

// Another service's function answering one fixed reply, or running the given handler
function service(answer: (request: { op: string; payload: JsonValue; ctx: { ownerId: string } }) => Promise<object> | object) {
  const sent: Array<{ fn: string; op: string; payload: JsonValue; ownerId: string }> = [];
  const client = {
    async send(cmd: { input: { FunctionName: string; Payload: Uint8Array } }) {
      const request = JSON.parse(new TextDecoder().decode(cmd.input.Payload));
      sent.push({ fn: cmd.input.FunctionName, op: request.op, payload: request.payload, ownerId: request.ctx.ownerId });
      return { Payload: new TextEncoder().encode(JSON.stringify(await answer(request))) };
    },
  } as object as LambdaSendClient;
  return { client, sent };
}

describe("channel.get for other services", () => {
  it("returns exactly the contract", async () => {
    const res = await internal([record(1, { bible, voiceId: "nova", bibleRevisions: [{ n: 1, bible, at: 5 }] })])("channel.get", { id: CHANNEL_ID });
    assert.ok(res.ok);
    assert.deepEqual(ChannelContractSchema.parse(res.data), {
      id: CHANNEL_ID,
      name: "Channel 1",
      language: "en",
      status: "active",
      bibleStatus: "approved",
      bible,
      artStyleId: STYLE_ID,
      voiceId: "nova",
    });
  });

  it("is NotFound for another owner and Validation for a bad request", async () => {
    const call = internal([record(1)]);
    const foreign = await call("channel.get", { id: CHANNEL_ID }, "owner-2");
    assert.equal(!foreign.ok && foreign.error.type, "NotFound");
    for (const payload of [{ id: "name#channel 1" }, { id: CHANNEL_ID, owner: "owner-1" }, null]) {
      const bad = await call("channel.get", payload);
      assert.equal(!bad.ok && bad.error.type, "Validation");
    }
  });

  it("answers the client of the ai service", async () => {
    const call = internal([record(1, { bible })]);
    const lambda = service((r) => call(r.op, r.payload, r.ctx.ownerId));
    const res = await getOwnedChannel(lambda.client, "dev", CHANNEL_ID, ctx);
    assert.equal(res.ok && res.data.id, CHANNEL_ID);
    assert.equal(lambda.sent[0]!.fn, "vf-dev-channels-internal");
  });

  it("offers no other op", async () => {
    for (const op of ["channelRepo.get", "channelRepo.put", "channels.query.list"]) {
      assert.equal((await internal([record(1)])(op, { id: CHANNEL_ID })).ok, false, op);
    }
  });
});

describe("channel.countByArtStyle", () => {
  const items = [
    record(1),
    record(2, { status: "archived" }),
    record(3, { artStyleId: OTHER_STYLE_ID }),
    record(4, { status: "draft", bibleStatus: "none" }),
    record(5, { owner: "owner-2" }),
  ];

  it("counts the caller's channels over every page, archived ones too", async () => {
    const call = internal(items);
    assert.deepEqual(await call("channel.countByArtStyle", { artStyleId: STYLE_ID }), ok({ count: 3 }));
    assert.deepEqual(await call("channel.countByArtStyle", { artStyleId: STYLE_ID }, "owner-2"), ok({ count: 1 }));
    assert.deepEqual(await call("channel.countByArtStyle", { artStyleId: STYLE_ID }, "owner-3"), ok({ count: 0 }));
  });

  it("refuses a bad style id", async () => {
    const bad = await internal(items)("channel.countByArtStyle", { artStyleId: "x" });
    assert.equal(!bad.ok && bad.error.type, "Validation");
  });

  it("answers the client of the styles service", async () => {
    const call = internal(items);
    const lambda = service((r) => call(r.op, r.payload, r.ctx.ownerId));
    assert.deepEqual(await countChannelsByStyle(lambda.client, "dev", STYLE_ID, ctx), ok({ count: 3 }));
  });
});

describe("calls from channels to other services", () => {
  const model = { provider: "openrouter", model: "vendor/text", params: { temperature: 1 }, fallbackModel: "vendor/spare" };

  it("asks ai for the bible model and the prompt of the job", async () => {
    const lambda = service(() => ok({ model, prompt: "MINE" }));
    const res = await resolveBibleStep(lambda.client, "dev", { channelId: CHANNEL_ID, promptKey: "bibleRevision" }, ctx);
    assert.deepEqual(res, ok({ setting: model, instructions: "MINE" }));
    assert.deepEqual(lambda.sent, [
      {
        fn: "vf-dev-ai-internal",
        op: "ai.resolve",
        payload: { channelId: CHANNEL_ID, step: "bible", promptKey: "bibleRevision" },
        ownerId: "owner-1",
      },
    ]);
  });

  it("leaves the instructions out without an own prompt, and fails without a model", async () => {
    const input = { channelId: CHANNEL_ID, promptKey: "bible" as const };
    assert.deepEqual(await resolveBibleStep(service(() => ok({ model })).client, "dev", input, ctx), ok({ setting: model }));
    const none = await resolveBibleStep(service(() => ok({ model: null })).client, "dev", input, ctx);
    assert.equal(!none.ok && none.error.type, "Validation");
    const failure = err("Validation", "Model is disabled");
    assert.deepEqual(await resolveBibleStep(service(() => failure).client, "dev", input, ctx), failure);
  });

  it("asks styles for the caller's art style", async () => {
    const style = { id: STYLE_ID, name: "Ink", basePrompt: "ink", palette: [], aspectRatio: "16:9" };
    const lambda = service(() => ok(style));
    assert.deepEqual(await getOwnedStyle(lambda.client, "dev", STYLE_ID, ctx), ok(style));
    assert.deepEqual(lambda.sent, [{ fn: "vf-dev-styles-internal", op: "style.get", payload: { id: STYLE_ID }, ownerId: "owner-1" }]);
  });

  it("asks account for the key on every paid call and never for a mock model", async () => {
    const lambda = service(() => ok({ apiKey: "owner-value" }));
    const keys: Array<string | undefined> = [];
    const factory = (_provider: string, apiKey?: string): ProviderBundle => {
      keys.push(apiKey);
      return createProviders("mock");
    };
    const input = { channel: { name: "n", nicheSeed: "s", language: "en" } };
    const run = (provider: "mock" | "openrouter") =>
      aiGenerateBible({ ...input, setting: { provider, model: "m", params: {} } }, () => fetchOpenRouterKey(lambda.client, "dev", ctx), factory);
    assert.equal((await run("mock")).ok, true);
    assert.equal(lambda.sent.length, 0);
    assert.equal((await run("openrouter")).ok, true);
    assert.equal((await run("openrouter")).ok, true);
    assert.deepEqual(keys, [undefined, "owner-value", "owner-value"]);
    assert.deepEqual(lambda.sent.map((s) => [s.fn, s.op, s.ownerId]), Array(2).fill(["vf-dev-account-openrouterkey", "secret.openRouterKey", "owner-1"]));
  });
});

describe("channels wiring", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), "services/channels", path), "utf8").replace(/\s+/g, " ");
  const grants = (src: string) =>
    src.match(/actions: \[[^\]]*\], resources: [^}]*/g)?.map((s) => s.trim().replace(/,$/, ""));

  it("channels-internal only reads the channel table", () => {
    const src = read("infra/internal.infrastructure.ts");
    assert.match(src, /new sst\.aws\.Function\("ChannelsInternal", \{ handler: "internal\/internal\.handler\.handler"/);
    assert.deepEqual(grants(src), ['actions: ["dynamodb:GetItem", "dynamodb:Query"], resources: [channelTable.arn]']);
  });

  it("the infrastructure Lambda uses only its own table and three functions, and no secrets", () => {
    const src = read("infra/layers.infrastructure.ts");
    assert.deepEqual(grants(src), [
      'actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"], resources: [channelTable.arn]',
      'actions: ["lambda:InvokeFunction"], resources: [openRouterKeyFnArn, aiInternalArn, stylesInternalArn]',
      'actions: ["lambda:InvokeFunction"], resources: [infraFn.arn, domainFn.arn]',
      'actions: ["lambda:InvokeFunction"], resources: [appFn.arn]',
    ]);
    assert.doesNotMatch(src, /ssm:|vf-secrets/);
  });

  it("the grants are the listed calls, and vf-boundary-channels allows each on both stages", () => {
    const calls = SERVICE_CALLS.filter((call) => call.callers.includes("channels"));
    assert.deepEqual(calls.map((c) => `${c.owner}-${c.fn}`), ["account-openrouterkey", "ai-internal", "styles-internal"]);
    const layers = read("infra/layers.infrastructure.ts");
    const boundary = buildServiceBoundary("111122223333", "eu-west-1", "channels");
    const invoke = boundary.Statement.find((statement) => statement.Action.includes("lambda:InvokeFunction"));
    for (const call of calls) {
      assert.ok(layers.includes(`serviceFunctionName(stage, "${call.owner}", "${call.fn}")`), call.owner);
      for (const stage of ["dev", "live"] as const) {
        const arn = `arn:aws:lambda:eu-west-1:111122223333:function:${serviceFunctionName(stage, call.owner, call.fn)}`;
        assert.ok(invoke?.Resource?.includes(arn), arn);
      }
    }
  });

  it("every route except health needs a login and is served; the moved routes are gone", async () => {
    const { channelsRoutes } = await import("@vf/channels/api/routes/routes");
    const src = read("infra/api.infrastructure.ts");
    const listed = [...(/PROTECTED_ROUTES = \[([^\]]*)\]/.exec(src)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const served = channelsRoutes.filter((r) => r.auth !== false).map((r) => `${r.method} ${r.path.replace(/:(\w+)/g, "{$1}")}`);
    assert.deepEqual([...listed].sort(), [...served].sort());
    assert.equal(listed.length, 12);
    assert.ok(listed.every((route) => route.includes(" /channels") && !route.includes("/models")));
    assert.deepEqual(channelsRoutes.filter((r) => r.auth === false).map((r) => r.path), ["/channels/health"]);
    assert.match(src, /publicRoutes: \["GET \/channels\/health"\]/);
  });
});
