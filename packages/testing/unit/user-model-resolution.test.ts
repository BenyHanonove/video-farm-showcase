// Node built-in test runner and assertions
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK clients replaced by in-memory fakes
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared contracts
import { EnvKey, type JsonObject, type LayerResponse, type ModelStep, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Runtime helper under test
import { resolveUserModel, type DynamoReadClient } from "@vf/runtime";

// Service resolvers under test
import { ModelSettingDtoSchema } from "@vf/ai/domain/model/model.schema";
import { listEffectiveModels, resolveModelStep as resolveAiModelStep } from "@vf/ai/infrastructure/model/read.repository";
import { resolveModelStep } from "@vf/channels/infrastructure/model/read.repository";
import { resolveModelUpstream } from "@vf/pitches/infrastructure/ai/ai.ops";

const CHANNEL = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
const VIDEO = "01HZX3K5N8Q2R4T6V8W0Y1Z3B6";
const TABLES = { settings: "settings", catalog: "catalog" };
const AI_TABLES = { selection: "selection", catalog: "catalog" };
const DEFAULT_MODEL = "stage/default";
const STAGE_KEY = "stage-value";

const ctxOf = (ownerId: string): RequestContext => ({ requestId: "r", ownerId, stage: "dev" });

interface SentInput {
  TableName?: string;
  Name?: string;
  Key?: Record<string, string>;
}
interface SentCommand {
  input: SentInput;
}

// Rows keyed by "<table>|<key values>" and SSM parameters keyed by name
const rows = new Map<string, JsonObject>();
const params = new Map<string, string>();
const reads: SentInput[] = [];

async function sendDoc(cmd: object): Promise<{ Item?: JsonObject; Items?: JsonObject[] }> {
  const { input } = cmd as SentCommand;
  reads.push(input);
  if (!input.Key) return { Items: [] };
  return { Item: rows.get([input.TableName, ...Object.values(input.Key)].join("|")) };
}

async function sendSsm(cmd: object): Promise<{ Parameter: { Value: string } }> {
  const { input } = cmd as SentCommand;
  reads.push(input);
  const value = params.get(input.Name ?? "");
  if (value === undefined) throw Object.assign(new Error("missing"), { name: "ParameterNotFound" });
  return { Parameter: { Value: value } };
}

const client = { send: sendDoc } as object as DynamoReadClient;
const doc = client as object as DynamoDBDocumentClient;
const ssm = { send: sendSsm } as object as SSMClient;

// Select a model for one owner and put it in that owner's catalog
function select(ownerId: string, field: "textModelId" | "imageModelId" | "speechModelId", modelId: string, enabled = true): void {
  rows.set(`settings|${ownerId}`, { userId: ownerId, hasOpenRouterKey: false, updatedAt: 1, [field]: modelId });
  rows.set(`selection|${ownerId}`, { userId: ownerId, updatedAt: 1, [field]: modelId });
  const capability = field.replace("ModelId", "");
  rows.set(`catalog|${ownerId}|${modelId}`, { owner: ownerId, modelId, name: "n", capability, enabled, createdAt: 1 });
}

function overrideChannel(ownerId: string, step: ModelStep, model: string): void {
  rows.set(`models|${CHANNEL}|${step}`, { channelId: CHANNEL, step, owner: ownerId, provider: "openrouter", model, params: {}, timestamp: 1 });
}

function assertDisabled<T>(res: LayerResponse<T>, modelId: string): void {
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.equal(res.error.type, "Validation");
  assert.ok(res.error.message.includes(modelId));
}

beforeEach(() => {
  rows.clear();
  params.clear();
  reads.length = 0;
  for (const step of ["bible", "pitch", "research", "script", "image"]) {
    params.set(`/vf/dev/defaults/${step}`, JSON.stringify({ provider: "openrouter", model: DEFAULT_MODEL, params: {} }));
  }
  params.set("/vf/dev/openrouter/api-key", STAGE_KEY);
});

describe("resolveUserModel", () => {
  it("returns the selection of the step's capability", async () => {
    select("owner-a", "imageModelId", "vendor/img:free");
    assert.deepEqual(await resolveUserModel(client, TABLES, "owner-a", "thumbnail"), {
      ok: true,
      data: { provider: "openrouter", model: "vendor/img:free", params: {} },
    });
  });

  it("returns null without a settings row or without a selection for the capability", async () => {
    assert.deepEqual(await resolveUserModel(client, TABLES, "owner-a", "voice"), { ok: true, data: null });
    select("owner-a", "textModelId", "vendor/text");
    assert.deepEqual(await resolveUserModel(client, TABLES, "owner-a", "voice"), { ok: true, data: null });
  });

  it("returns the selected voice for the voice step only", async () => {
    select("owner-a", "speechModelId", "vendor/tts");
    rows.set("settings|owner-a", { ...rows.get("settings|owner-a")!, speechVoice: "Dennis" });
    const res = await resolveUserModel(client, TABLES, "owner-a", "voice");
    assert.deepEqual(res.ok && res.data?.params, { voice: "Dennis" });
  });

  it("disabled selection returns Validation naming the model", async () => {
    select("owner-a", "textModelId", "vendor/text", false);
    assertDisabled(await resolveUserModel(client, TABLES, "owner-a", "script"), "vendor/text");
  });

  it("never serves a step with a model of another capability", async () => {
    select("owner-a", "imageModelId", "vendor/voice");
    rows.set("catalog|owner-a|vendor/voice", { owner: "owner-a", modelId: "vendor/voice", name: "n", capability: "speech", enabled: true, createdAt: 1 });
    const res = await resolveUserModel(client, TABLES, "owner-a", "image");
    assert.equal(!res.ok && res.error.type, "Validation");
  });

  it("a selection missing from the caller's own catalog returns Validation naming the model", async () => {
    select("owner-a", "textModelId", "vendor/text");
    rows.delete("catalog|owner-a|vendor/text");
    rows.set("catalog|owner-b|vendor/text", { owner: "owner-b", modelId: "vendor/text", name: "n", capability: "text", enabled: true, createdAt: 1 });
    assertDisabled(await resolveUserModel(client, TABLES, "owner-a", "script"), "vendor/text");
  });
});

// Same order in every resolver: channel override, user selection, stage default
const resolvers: Array<{ name: string; step: ModelStep; resolve: () => Promise<LayerResponse<ModelStepConfig>> }> = [
  {
    name: "resolveModelStep (ai)",
    step: "bible",
    resolve: () => resolveAiModelStep(client, ssm, "models", "dev", CHANNEL, "bible", ctxOf("owner-a"), AI_TABLES),
  },
  {
    name: "resolveModelStep (channels)",
    step: "bible",
    resolve: () => resolveModelStep(client, ssm, "models", "dev", CHANNEL, "bible", ctxOf("owner-a"), TABLES),
  },
  {
    name: "resolveModelUpstream (pitches)",
    step: "pitch",
    resolve: () => resolveModelUpstream(doc, ssm, "models", "dev", CHANNEL, "pitch", "owner-a", TABLES),
  },
];

for (const { name, step, resolve } of resolvers) {
  describe(`${name} order`, () => {
    const modelOf = async (): Promise<string> => {
      const res = await resolve();
      assert.equal(res.ok, true);
      return res.ok ? res.data.model : "";
    };

    it("channel override wins over user selection", async () => {
      overrideChannel("owner-a", step, "channel/model");
      select("owner-a", "textModelId", "vendor/text");
      assert.equal(await modelOf(), "channel/model");
    });

    it("user selection wins over stage default", async () => {
      select("owner-a", "textModelId", "vendor/text");
      assert.equal(await modelOf(), "vendor/text");
    });

    it("no selection falls back to default", async () => {
      select("owner-b", "textModelId", "vendor/other");
      assert.equal(await modelOf(), DEFAULT_MODEL);
    });

    it("disabled selection returns Validation and never reads the default", async () => {
      select("owner-a", "textModelId", "vendor/text", false);
      assertDisabled(await resolve(), "vendor/text");
      assert.equal(reads.some((r) => r.Name !== undefined), false);
    });
  });
}

describe("ai effective model list", () => {
  it("reports user selections with source user", async () => {
    select("owner-a", "textModelId", "vendor/text");
    const res = await listEffectiveModels(client, ssm, "models", "dev", CHANNEL, ctxOf("owner-a"), AI_TABLES);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    const bible = res.data.find((r) => r.step === "bible");
    assert.equal(bible?.source, "user");
    assert.equal(ModelSettingDtoSchema.safeParse(bible).success, true);
    assert.equal(res.data.find((r) => r.step === "image")?.source, "default");
  });

  it("disabled selection makes the list return Validation naming the model", async () => {
    select("owner-a", "textModelId", "vendor/text", false);
    assertDisabled(await listEffectiveModels(client, ssm, "models", "dev", CHANNEL, ctxOf("owner-a"), AI_TABLES), "vendor/text");
  });

  it("a broken stage default fails the list instead of hiding the step", async () => {
    params.set("/vf/dev/defaults/image", "not json");
    const res = await listEffectiveModels(client, ssm, "models", "dev", CHANNEL, ctxOf("owner-a"), AI_TABLES);
    assert.equal(!res.ok && res.error.type, "Upstream");
  });

  it("still skips steps that have no stage default", async () => {
    params.delete("/vf/dev/defaults/image");
    const res = await listEffectiveModels(client, ssm, "models", "dev", CHANNEL, ctxOf("owner-a"), AI_TABLES);
    assert.equal(res.ok, true);
    if (res.ok) assert.deepEqual(res.data.map((r) => r.step).sort(), ["bible", "pitch", "research", "script"]);
  });
});

// Real composition roots with faked AWS clients and fetch
describe("selection and key reach the provider", () => {
  type LayerHandler = (event: JsonObject) => Promise<LayerResponse<object | string | number | boolean | null | void | undefined>>;
  const calls: Array<{ model: string; auth: string }> = [];
  let channels: LayerHandler;
  let pitches: LayerHandler;
  let production: LayerHandler;
  const env = {
    [EnvKey.Stage]: "dev",
    [EnvKey.ModelTableName]: "models",
    [EnvKey.UserSettingsTableName]: TABLES.settings,
    [EnvKey.ModelCatalogTableName]: TABLES.catalog,
    [EnvKey.ChannelTableName]: "channels",
    [EnvKey.PitchTableName]: "pitches",
    [EnvKey.VideoTableName]: "videos",
    [EnvKey.AssetsBucket]: "bucket",
  };
  const savedEnv = Object.keys(env).map((key) => [key, process.env[key]] as const);

  before(async () => {
    Object.assign(process.env, env);
    mock.method(DynamoDBDocumentClient.prototype, "send", sendDoc);
    mock.method(SSMClient.prototype, "send", sendSsm);
    mock.method(S3Client.prototype, "send", async () => ({}));
    mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { model: string };
      calls.push({ model: body.model, auth: new Headers(init.headers).get("authorization") ?? "" });
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }], usage: { cost: 0.01 } }), {
        headers: { "content-type": "application/json" },
      });
    });
    channels = (await import("@vf/channels/infrastructure/index")).handler as object as LayerHandler;
    pitches = (await import("@vf/pitches/infrastructure/index")).handler as object as LayerHandler;
    production = (await import("@vf/production/infrastructure/index")).handler as object as LayerHandler;
  });

  after(() => {
    mock.restoreAll();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(() => {
    calls.length = 0;
  });

  // The readers cache keys per warm Lambda, so each test uses its own owners
  const giveKey = (ownerId: string): void => {
    params.set(`/vf-secrets/dev/users/${ownerId}/openrouter-key`, `${ownerId}-value`);
  };

  const resolveSetting = async (handler: LayerHandler, op: string, step: ModelStep, ownerId: string): Promise<JsonObject> => {
    const res = await handler({ op, payload: { channelId: CHANNEL, step }, ctx: { ...ctxOf(ownerId) } });
    assert.equal(res.ok, true);
    return (res.ok ? res.data : {}) as JsonObject;
  };

  it("channels: selection reaches the provider with the user's key", async () => {
    select("chan-user", "textModelId", "vendor/text");
    giveKey("chan-user");
    const setting = await resolveSetting(channels, "modelRepo.resolveStep", "bible", "chan-user");
    const cases: Array<[string, JsonObject]> = [
      ["ai.reviseBible", { currentBible: {}, comment: "c", setting }],
      ["ai.generateBible", { channel: { id: CHANNEL, name: "n", nicheSeed: "x", language: "en" }, setting }],
    ];
    for (const [op, payload] of cases) {
      calls.length = 0;
      await channels({ op, payload, ctx: { ...ctxOf("chan-user") } });
      assert.deepEqual(calls[0], { model: "vendor/text", auth: "Bearer chan-user-value" }, op);
    }
  });

  it("pitches: selection reaches the provider with the user's key", async () => {
    select("pitch-user", "textModelId", "vendor/text");
    giveKey("pitch-user");
    const setting = await resolveSetting(pitches, "modelRead.resolveStep", "pitch", "pitch-user");
    const cases: Array<[string, JsonObject]> = [
      ["ai.generatePitches", { bible: {}, existingTopics: [], count: 1, setting }],
      ["ai.revisePitch", { title: "t", brief: {}, comment: "c", setting }],
    ];
    for (const [op, payload] of cases) {
      calls.length = 0;
      await pitches({ op, payload, ctx: { ...ctxOf("pitch-user") } });
      assert.deepEqual(calls[0], { model: "vendor/text", auth: "Bearer pitch-user-value" }, op);
    }
  });

  it("pitches: the concept thumbnail uses the selected image model and the user's key", async () => {
    select("thumb-user", "imageModelId", "vendor/img");
    giveKey("thumb-user");
    const setting = await resolveSetting(pitches, "modelRead.resolveStep", "image", "thumb-user");
    // The fake reply holds no image, so only the outgoing request matters here
    const res = await pitches({
      op: "ai.generateConceptThumb",
      payload: { channelId: CHANNEL, pitchId: VIDEO, revision: 1, hook: "h", setting },
      ctx: { ...ctxOf("thumb-user") },
    });
    assert.ok(res && "ok" in res && !res.ok);
    assert.deepEqual(calls[0], { model: "vendor/img", auth: "Bearer thumb-user-value" });
  });

  const research = (ownerId: string) => {
    rows.set(`channels|${ownerId}|${CHANNEL}`, { status: "active" });
    rows.set(`pitches|${CHANNEL}|${VIDEO}`, { title: "t", brief: {} });
    return production({
      op: "build.research",
      payload: { channelId: CHANNEL, videoId: VIDEO, pitchId: VIDEO },
      ctx: { ...ctxOf(ownerId) },
    });
  };

  it("production resolves the key with the run's ownerId", async () => {
    for (const ownerId of ["run-one", "run-two"]) {
      select(ownerId, "textModelId", `vendor/${ownerId}`);
      giveKey(ownerId);
      assert.equal((await research(ownerId)).ok, true);
    }
    // A user without a key or a selection gets the stage key and default
    assert.equal((await research("run-three")).ok, true);
    assert.deepEqual(calls, [
      { model: "vendor/run-one", auth: "Bearer run-one-value" },
      { model: "vendor/run-two", auth: "Bearer run-two-value" },
      { model: DEFAULT_MODEL, auth: `Bearer ${STAGE_KEY}` },
    ]);
  });

  it("production: channel override wins over user selection", async () => {
    overrideChannel("run-four", "research", "channel/model");
    select("run-four", "textModelId", "vendor/text");
    assert.equal((await research("run-four")).ok, true);
    assert.equal(calls[0]?.model, "channel/model");
  });

  it("production: an unreadable channel override is an error, not a missing override", async () => {
    rows.set(`models|${CHANNEL}|research`, { channelId: CHANNEL, step: "research", provider: "unknown", model: "m" });
    select("run-six", "textModelId", "vendor/text");
    const res = await research("run-six");
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Upstream");
    assert.equal(calls.length, 0);
  });

  it("production: disabled selection returns Validation naming the model and calls no provider", async () => {
    select("run-five", "textModelId", "vendor/text", false);
    assertDisabled(await research("run-five"), "vendor/text");
    assert.equal(calls.length, 0);
  });
});
