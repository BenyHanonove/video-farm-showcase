// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK clients replaced by in-memory fakes
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared contracts
import type { JsonObject, LayerResponse, ModelStep, ModelStepConfig, RequestContext } from "@vf/shared";

// Runtime client type
import type { DynamoReadClient } from "@vf/runtime";

// Service helpers under test
import { ModelSettingDtoSchema } from "@vf/ai/domain/model/model.schema";
import { listEffectiveModels, resolveModelStep } from "@vf/ai/infrastructure/model/read.repository";
import { resolveUserModel } from "@vf/ai/infrastructure/model/userModel.helper";

const CHANNEL = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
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

describe("resolveUserModel (ai)", () => {
  it("returns the selection of the step's capability", async () => {
    select("owner-a", "imageModelId", "vendor/img:free");
    assert.deepEqual(await resolveUserModel(client, AI_TABLES, "owner-a", "thumbnail"), {
      ok: true,
      data: { provider: "openrouter", model: "vendor/img:free", params: {} },
    });
  });

  it("returns null without a selection row or without a selection for the capability", async () => {
    assert.deepEqual(await resolveUserModel(client, AI_TABLES, "owner-a", "voice"), { ok: true, data: null });
    select("owner-a", "textModelId", "vendor/text");
    assert.deepEqual(await resolveUserModel(client, AI_TABLES, "owner-a", "voice"), { ok: true, data: null });
  });

  it("disabled selection returns Validation naming the model", async () => {
    select("owner-a", "textModelId", "vendor/text", false);
    assertDisabled(await resolveUserModel(client, AI_TABLES, "owner-a", "script"), "vendor/text");
  });

  it("never serves a step with a model of another capability", async () => {
    select("owner-a", "imageModelId", "vendor/voice");
    rows.set("catalog|owner-a|vendor/voice", { owner: "owner-a", modelId: "vendor/voice", name: "n", capability: "speech", enabled: true, createdAt: 1 });
    const res = await resolveUserModel(client, AI_TABLES, "owner-a", "image");
    assert.equal(!res.ok && res.error.type, "Validation");
  });

  it("a selection missing from the caller's own catalog returns Validation naming the model", async () => {
    select("owner-a", "textModelId", "vendor/text");
    rows.delete("catalog|owner-a|vendor/text");
    rows.set("catalog|owner-b|vendor/text", { owner: "owner-b", modelId: "vendor/text", name: "n", capability: "text", enabled: true, createdAt: 1 });
    assertDisabled(await resolveUserModel(client, AI_TABLES, "owner-a", "script"), "vendor/text");
  });
});

// Order of the resolver: channel override, user selection, stage default
const resolvers: Array<{ name: string; step: ModelStep; resolve: () => Promise<LayerResponse<ModelStepConfig>> }> = [
  {
    name: "resolveModelStep (ai)",
    step: "bible",
    resolve: () => resolveModelStep(client, ssm, "models", "dev", CHANNEL, "bible", ctxOf("owner-a"), AI_TABLES),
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

// Unused imports removed with legacy production table test
