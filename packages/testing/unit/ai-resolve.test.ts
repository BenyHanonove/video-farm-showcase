// Node built-in test runner, assertions and filesystem helpers
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// External AWS SDK client type
import type { SSMClient } from "@aws-sdk/client-ssm";

// Shared contracts and the list of calls between services
import {
  AiResolveContractSchema,
  EnvKey,
  err,
  logger,
  ok,
  SERVICE_CALLS,
  type AiResolveContract,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime clients faked in this file
import type { DynamoReadClient, LambdaSendClient } from "@vf/runtime";

// Modules under test
import { setModelCommand } from "@vf/ai/application/commands/model/model.set";
import { getChannelModelsQuery } from "@vf/ai/application/queries/model/model.get";
import { SelectModelsRequestSchema } from "@vf/ai/domain/user/user.schema";
import { AiChannelModelRecordSchema } from "@vf/ai/domain/model/model.schema";
import { getOwnedChannel } from "@vf/ai/infrastructure/channel/channel.ops";

// Load the composition roots with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const restoreStage = () => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
};
const { createAiInternalHandler } = await import("@vf/ai/internal/internal.handler");
const { createAiApiHandler } = await import("@vf/ai/api/index");
restoreStage();

const CHANNEL = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
const TABLES = { channelModel: "models", selection: "selection", catalog: "catalog", prompt: "prompts" };
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };

// Rows keyed by "<table>|<key values>" and SSM parameters keyed by name
const rows = new Map<string, JsonObject>();
const params = new Map<string, string>();
const paramReads: string[] = [];

const client = {
  async send(cmd: { input: { TableName: string; Key: Record<string, string> } }) {
    const item = rows.get([cmd.input.TableName, ...Object.values(cmd.input.Key)].join("|"));
    return item ? { Item: item } : {};
  },
} as object as DynamoReadClient;
const ssm = {
  async send(cmd: { input: { Name: string } }) {
    paramReads.push(cmd.input.Name);
    const value = params.get(cmd.input.Name);
    if (value === undefined) throw Object.assign(new Error("missing"), { name: "ParameterNotFound" });
    return { Parameter: { Value: value } };
  },
} as object as SSMClient;

const handler = createAiInternalHandler({ client, ssm, tables: TABLES, stage: "dev" });
const call = async (payload: JsonValue, ownerId = ctx.ownerId, op = "ai.resolve") =>
  (await handler({ op, payload, ctx: { ...ctx, ownerId } })) as LayerResponse<AiResolveContract>;

async function resolved(payload: JsonValue, ownerId?: string): Promise<AiResolveContract> {
  const res = await call(payload, ownerId);
  if (!res.ok) assert.fail(res.error.message);
  // Callers accept only this exact shape
  return AiResolveContractSchema.parse(res.data);
}

// Stored rows of one owner
function override(ownerId: string, model: string, over: JsonObject = {}): void {
  rows.set(`models|${CHANNEL}|script`, {
    channelId: CHANNEL, step: "script", owner: ownerId, provider: "openrouter", model, params: {}, timestamp: 1, ...over,
  });
}
function select(ownerId: string, capability: "text" | "speech" | "video", modelId: string, enabled = true): void {
  rows.set(`selection|${ownerId}`, { userId: ownerId, updatedAt: 1, [`${capability}ModelId`]: modelId });
  rows.set(`catalog|${ownerId}|${modelId}`, { owner: ownerId, modelId, name: "n", capability, enabled, createdAt: 1 });
}
function ownPrompt(ownerId: string, promptKey: string, template: string): void {
  rows.set(`prompts|${ownerId}|${promptKey}`, { owner: ownerId, promptKey, template, version: 1, timestamp: 1, lastEditor: "api" });
}

beforeEach(() => {
  rows.clear();
  params.clear();
  paramReads.length = 0;
  params.set("/vf/dev/defaults/script", JSON.stringify({ provider: "openrouter", model: "stage/default", params: { temperature: 1 }, fallbackModel: "stage/fallback" }));
});

describe("ai.resolve model", () => {
  it("takes the channel override, then the user's selection, then the stage default", async () => {
    override("owner-a", "channel/model", { fallbackModel: "channel/fallback", params: { top_p: 1 } });
    select("owner-a", "text", "vendor/text");
    const request = { channelId: CHANNEL, step: "script" };
    assert.deepEqual(await resolved(request), {
      model: { provider: "openrouter", model: "channel/model", params: { top_p: 1 }, fallbackModel: "channel/fallback" },
    });

    rows.delete(`models|${CHANNEL}|script`);
    assert.deepEqual(await resolved(request), { model: { provider: "openrouter", model: "vendor/text", params: {} } });
    assert.deepEqual(paramReads, []);

    rows.clear();
    assert.deepEqual(await resolved(request), {
      model: { provider: "openrouter", model: "stage/default", params: { temperature: 1 }, fallbackModel: "stage/fallback" },
    });
  });

  it("without a channelId ignores overrides", async () => {
    override("owner-a", "channel/model");
    assert.equal((await resolved({ step: "script" })).model?.model, "stage/default");
  });

  it("never uses another owner's override or selection", async () => {
    override("owner-b", "other/model");
    select("owner-b", "text", "other/text");
    assert.equal((await resolved({ channelId: CHANNEL, step: "script" })).model?.model, "stage/default");
  });

  it("answers null for video without a selection and never looks for a default", async () => {
    assert.deepEqual(await resolved({ channelId: CHANNEL, step: "video" }), { model: null });
    assert.deepEqual(paramReads, []);
    select("owner-a", "video", "vendor/clip");
    assert.equal((await resolved({ channelId: CHANNEL, step: "video" })).model?.model, "vendor/clip");
  });

  it("a selected model that is disabled or gone is Validation, never the default", async () => {
    select("owner-a", "text", "vendor/text", false);
    for (const setup of [() => undefined, () => rows.delete("catalog|owner-a|vendor/text")]) {
      setup();
      const res = await call({ step: "script" });
      assert.equal(!res.ok && res.error.type, "Validation");
      assert.match(res.ok ? "" : res.error.message, /vendor\/text/);
    }
    assert.deepEqual(paramReads, []);
  });

  it("the speech selection carries no voice", async () => {
    select("owner-a", "speech", "vendor/tts");
    assert.deepEqual((await resolved({ step: "voice" })).model?.params, {});
  });

  it("a missing default is Validation and a broken one is Upstream", async () => {
    params.clear();
    const missing = await call({ step: "script" });
    assert.equal(!missing.ok && missing.error.type, "Validation");
    for (const value of ["not json", "[]", `{"provider":"openrouter"}`, `{"provider":"other","model":"m"}`]) {
      params.set("/vf/dev/defaults/script", value);
      const broken = await call({ step: "script" });
      assert.equal(!broken.ok && broken.error.type, "Upstream", value);
    }
  });

  it("rejects an invalid request and any other op", async () => {
    for (const payload of [{}, null, { step: "nope" }, { step: "script", channelId: "x" }, { step: "script", promptKey: "nope" }, { step: "script", ownerId: "owner-b" }]) {
      const res = await call(payload);
      assert.equal(!res.ok && res.error.type, "Validation", JSON.stringify(payload));
    }
    const other = await call({ step: "script" }, "owner-a", "userRepo.selectModels");
    assert.equal(!other.ok && other.error.type, "Validation");
  });
});

describe("ai.resolve prompt", () => {
  it("returns the caller's own prompt and omits it otherwise", async () => {
    ownPrompt("owner-a", "chapter", "Mine");
    assert.equal((await resolved({ step: "script", promptKey: "chapter" })).prompt, "Mine");
    assert.equal("prompt" in (await resolved({ step: "script" })), false);
    assert.equal("prompt" in (await resolved({ step: "script", promptKey: "outline" })), false);
    params.set("/vf/dev/defaults/script", JSON.stringify({ provider: "mock", model: "mock" }));
    assert.equal("prompt" in (await resolved({ step: "script", promptKey: "chapter" }, "owner-b")), false);
  });

  it("an unreadable prompt is logged and falls back to the default", async (t) => {
    const logged = t.mock.method(logger, "error", () => undefined);
    rows.set("prompts|owner-a|chapter", { owner: "owner-a", promptKey: "chapter" });
    assert.equal("prompt" in (await resolved({ step: "script", promptKey: "chapter" })), false);
    assert.equal(logged.mock.callCount(), 1);
  });
});

describe("channel ownership of overrides", () => {
  // Lambda client answering as channels-internal
  function channels(reply: object) {
    const sent: Array<{ FunctionName: string; request: JsonObject }> = [];
    const lambda = {
      async send(cmd: { input: { FunctionName: string; Payload: Uint8Array } }) {
        sent.push({ FunctionName: cmd.input.FunctionName, request: JSON.parse(new TextDecoder().decode(cmd.input.Payload)) as JsonObject });
        return { Payload: new TextEncoder().encode(JSON.stringify(reply)) };
      },
    } as object as LambdaSendClient;
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        ops.push(op);
        if (op === "channelRead.get") return (await getOwnedChannel(lambda, "dev", (payload as { id: string }).id, ctx)) as never;
        if (op === "ai.validateSetModel") return ok({ step: "bible", provider: "mock", model: "mock", params: {} }) as never;
        if (op === "modelRepo.isModelValid") return ok({ valid: true }) as never;
        return ok([]) as never;
      },
    };
    return { sent, ops, invoker };
  }
  const input = { channelId: CHANNEL, step: "bible", provider: "mock", model: "mock" };

  it("a channel that channel.get does not return gives NotFound and stores nothing", async () => {
    const c = channels(err("NotFound", "Channel not found"));
    const set = await setModelCommand(c.invoker, input, ctx);
    assert.equal(!set.ok && set.error.type, "NotFound");
    const list = await getChannelModelsQuery(c.invoker, { channelId: CHANNEL }, ctx);
    assert.equal(!list.ok && list.error.type, "NotFound");
    assert.deepEqual(c.ops, ["channelRead.get", "channelRead.get"]);
    assert.deepEqual(c.sent[0], {
      FunctionName: "vf-dev-channels-internal",
      request: { op: "channel.get", payload: { id: CHANNEL }, ctx: { ...ctx } },
    });
  });

  it("the caller's channel lets the override be stored", async () => {
    const c = channels(ok({ id: CHANNEL, name: "n", language: "en", status: "draft", bibleStatus: "none", artStyleId: CHANNEL }));
    assert.equal((await setModelCommand(c.invoker, input, ctx)).ok, true);
    assert.deepEqual(c.ops, ["channelRead.get", "ai.validateSetModel", "modelRepo.isModelValid", "modelRepo.put"]);
  });

  it("a stored override must have an owner", () => {
    const record = { channelId: CHANNEL, step: "bible", provider: "mock", model: "mock", params: {}, timestamp: 1 };
    assert.equal(AiChannelModelRecordSchema.safeParse(record).success, false);
    assert.equal(AiChannelModelRecordSchema.safeParse({ ...record, owner: "owner-a" }).success, true);
  });
});

describe("PUT /me/models", () => {
  it("rejects speechVoice", async () => {
    assert.equal(SelectModelsRequestSchema.safeParse({ textModelId: "a/b", speechVoice: "onyx" }).success, false);
    const api = createAiApiHandler({ call: async () => assert.fail("must not reach the application") }, "dev");
    const res = await api({
      rawPath: "/me/models",
      headers: {},
      body: JSON.stringify({ speechVoice: "onyx" }),
      requestContext: {
        requestId: "req-1",
        http: { method: "PUT", path: "/me/models" },
        authorizer: { jwt: { claims: { sub: "owner-a", "cognito:groups": ["ADMIN"] }, scopes: [] } },
      },
    } as never);
    assert.equal(res.statusCode, 400);
  });
});

describe("ai wiring", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), "services/ai", path), "utf8").replace(/\s+/g, " ");

  it("ai-internal only reads the ai tables and the stage defaults", () => {
    const src = read("infra/internal.infrastructure.ts");
    const functions = src.split("new sst.aws.Function(").slice(1);
    assert.equal(functions.length, 1);
    assert.match(functions[0]!, /^\s*"AiInternal", \{ handler: "internal\/internal\.handler\.handler"/);
    assert.deepEqual(src.match(/actions: \[[^\]]*\]/g), ['actions: ["dynamodb:GetItem"]', 'actions: ["ssm:GetParameter"]']);
    assert.match(src, /`\/vf\/\$\{stage\}\/defaults\/\*`/);
    assert.deepEqual(SERVICE_CALLS.filter((c) => c.owner === "ai").map((c) => c.fn), ["internal"]);
    assert.match(read("sst.config.ts"), /args\.name \?\?= isLive \? `vf-ai-\$\{fn\}` : `vf-dev-ai-\$\{fn\}`/);
  });

  it("the infrastructure Lambda may invoke only channels-internal and use only its own tables", () => {
    const src = read("infra/layers.infrastructure.ts");
    assert.match(src, /channelsInternalArn = region\.apply\(\(r\) => buildLambdaFunctionArn\(r, accountId, serviceFunctionName\(stage, "channels", "internal"\)\)/);
    assert.deepEqual(src.match(/actions: \[[^\]]*\], resources: [^}]*/g)?.map((s) => s.trim().replace(/,$/, "")), [
      'actions: ["dynamodb:GetItem", "dynamodb:UpdateItem"], resources: [tables.selection.arn]',
      'actions: ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:Query"], resources: [tables.catalog.arn]',
      'actions: ["dynamodb:PutItem", "dynamodb:Query", "dynamodb:GetItem"], resources: [tables.channelModel.arn]',
      'actions: ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"], resources: [tables.prompt.arn]',
      'actions: ["ssm:GetParameter"], resources: [defaultsArn]',
      'actions: ["lambda:InvokeFunction"], resources: [channelsInternalArn]',
      'actions: ["lambda:InvokeFunction"], resources: [infraFn.arn, domainFn.arn]',
      'actions: ["lambda:InvokeFunction"], resources: [appFn.arn]',
    ]);
  });

  it("every route except health needs a login and is served", async () => {
    const { aiRoutes } = await import("@vf/ai/api/routes/routes");
    const src = read("infra/api.infrastructure.ts");
    const listed = [...(/PROTECTED_ROUTES = \[([^\]]*)\]/.exec(src)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const served = aiRoutes.filter((r) => r.auth !== false).map((r) => `${r.method} ${r.path.replace(/:(\w+)/g, "{$1}")}`);
    assert.deepEqual([...listed].sort(), [...served].sort());
    assert.equal(listed.length, 10);
    assert.deepEqual(aiRoutes.filter((r) => r.auth === false).map((r) => r.path), ["/ai/health"]);
    assert.match(src, /publicRoutes: \["GET \/ai\/health"\]/);
  });
});
