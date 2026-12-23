// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared contracts
import { EnvKey, ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";

// Provider models cache and runtime CQRS client types
import { ModelsCache } from "@vf/providers";
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Catalog modules under test
import { saveCatalogModelCommand } from "@vf/channels/application/commands/catalog/catalog.save";
import { validateCatalogModel } from "@vf/channels/domain/catalog/catalog.rules";
import { SaveCatalogModelRequestSchema } from "@vf/channels/domain/catalog/catalog.schema";
import { aiHasCapability } from "@vf/channels/infrastructure/ai/ai.ops";
import { getCatalogModel, listCatalogModels } from "@vf/channels/infrastructure/catalog/read.repository";
import { putCatalogModel } from "@vf/channels/infrastructure/catalog/write.repository";

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };

interface SentCommand {
  input: {
    Key?: Record<string, string>;
    UpdateExpression?: string;
    ExpressionAttributeValues?: Record<string, string | number | boolean>;
    KeyConditionExpression?: string;
    ConditionExpression?: string;
  };
}

// Write client that emulates the upsert and records what was sent
function fakeTable(existing?: { createdAt: number }) {
  const sent: SentCommand[] = [];
  const client: DynamoWriteClient = {
    async send(cmd) {
      const c = cmd as object as SentCommand;
      sent.push(c);
      const v = c.input.ExpressionAttributeValues!;
      return {
        Attributes: {
          ...c.input.Key,
          name: v[":name"]!,
          capability: v[":capability"]!,
          enabled: v[":enabled"]!,
          createdAt: existing?.createdAt ?? v[":now"]!,
        },
      };
    },
  };
  return { sent, client };
}

const row = {
  owner: "owner-a",
  modelId: "vendor/model:free",
  name: "Free",
  capability: "text",
  enabled: true,
  createdAt: 100,
};

const input = { modelId: "vendor/model:free", capability: "text" as const, name: "Free", enabled: true };

describe("model catalog repositories", () => {
  it("put stores the record under the caller's owner", async () => {
    const { sent, client } = fakeTable();
    const res = await putCatalogModel(client, "VF-ModelCatalog", { ...input, owner: "intruder" } as typeof input, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(sent[0]!.input.Key, { owner: "owner-a", modelId: "vendor/model:free" });
    if (res.ok) assert.equal("owner" in res.data, false);
  });

  it("vendor/model:free is stored unchanged", async () => {
    const { sent, client } = fakeTable();
    const res = await putCatalogModel(client, "VF-ModelCatalog", input, ctx);
    assert.equal(sent[0]!.input.Key?.modelId, "vendor/model:free");
    if (res.ok) assert.equal(res.data.modelId, "vendor/model:free");
    else assert.fail(res.error.message);
  });

  it("saving an existing model again keeps createdAt and updates enabled", async () => {
    const { sent, client } = fakeTable({ createdAt: 100 });
    const res = await putCatalogModel(client, "VF-ModelCatalog", { ...input, enabled: false }, ctx);
    assert.match(sent[0]!.input.UpdateExpression ?? "", /createdAt = if_not_exists\(createdAt, :now\)/);
    if (!res.ok) assert.fail(res.error.message);
    assert.equal(res.data.createdAt, 100);
    assert.equal(res.data.enabled, false);
  });

  it("a saved model's capability can never change", async () => {
    const { sent, client } = fakeTable();
    await putCatalogModel(client, "VF-ModelCatalog", input, ctx);
    assert.equal(sent[0]!.input.ConditionExpression, "attribute_not_exists(modelId) OR capability = :capability");

    const refuse: DynamoWriteClient = {
      async send() {
        throw Object.assign(new Error("failed"), { name: "ConditionalCheckFailedException" });
      },
    };
    const res = await putCatalogModel(refuse, "VF-ModelCatalog", input, ctx);
    assert.equal(!res.ok && res.error.type, "Conflict");
  });

  it("list returns only the caller's rows without owner", async () => {
    const sent: SentCommand[] = [];
    const client: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as SentCommand);
        return sent.length === 1
          ? { Items: [row], LastEvaluatedKey: { owner: "owner-a", modelId: row.modelId } }
          : { Items: [{ ...row, modelId: "vendor/other" }] };
      },
    };
    const res = await listCatalogModels(client, "VF-ModelCatalog", ctx);
    if (!res.ok) assert.fail(res.error.message);
    assert.equal(sent.length, 2);
    assert.equal(sent[0]!.input.ExpressionAttributeValues?.[":owner"], "owner-a");
    assert.deepEqual(res.data.map((m) => m.modelId), ["vendor/model:free", "vendor/other"]);
    assert.ok(res.data.every((m) => !("owner" in m)));
  });

  it("get reads the caller's key and returns null when missing", async () => {
    const sent: SentCommand[] = [];
    const client: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as SentCommand);
        return sent.length === 1 ? { Item: row } : {};
      },
    };
    const found = await getCatalogModel(client, "VF-ModelCatalog", row.modelId, ctx);
    const missing = await getCatalogModel(client, "VF-ModelCatalog", "vendor/none", ctx);
    assert.deepEqual(sent[0]!.input.Key, { owner: "owner-a", modelId: row.modelId });
    assert.equal(found.ok && found.data?.name, "Free");
    assert.equal(missing.ok && missing.data, null);
  });
});

describe("model catalog validation", () => {
  const cache = new ModelsCache(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: [{ id: "vendor/model:free", architecture: { output_modalities: ["text"] } }] }),
    text: async () => "",
  }) as never);

  // Invoker wiring the real domain rules and capability check
  function invoker(calls: string[]): Invoker {
    return {
      async call(_target, op, payload) {
        calls.push(op);
        if (op === "channel.validateCatalogModel") return validateCatalogModel(payload as JsonObject) as never;
        if (op === "ai.hasCapability") {
          return (await aiHasCapability(payload as { modelId: string; capability: "text" }, cache)) as never;
        }
        return ok(payload as JsonObject) as never;
      },
    };
  }

  it("unknown model or wrong capability returns Validation", async () => {
    for (const body of [
      { modelId: "vendor/unknown", capability: "text" },
      { modelId: "vendor/model:free", capability: "image" },
    ]) {
      const calls: string[] = [];
      const res = await saveCatalogModelCommand(invoker(calls), body, ctx);
      assert.equal(!res.ok && res.error.type, "Validation");
      assert.equal(calls.includes("catalogRepo.put"), false);
    }
  });

  it("defaults name to modelId and enabled to true", async () => {
    const res = await saveCatalogModelCommand(invoker([]), { modelId: "vendor/model:free", capability: "text" }, ctx);
    assert.deepEqual(res.ok && res.data, {
      modelId: "vendor/model:free",
      capability: "text",
      name: "vendor/model:free",
      enabled: true,
    });
  });

  it("rejects extra request fields such as owner", () => {
    const res = SaveCatalogModelRequestSchema.safeParse({ modelId: "a/b", capability: "text", owner: "x" });
    assert.equal(res.success, false);
  });
});

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsApiHandler } = await import("@vf/channels/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

describe("model catalog routes", () => {
  const event = (method: string, body?: JsonObject) =>
    ({
      rawPath: "/models/catalog",
      headers: {},
      body: body ? JSON.stringify(body) : undefined,
      requestContext: {
        requestId: "req-1",
        http: { method, path: "/models/catalog" },
        authorizer: { jwt: { claims: { sub: "owner-a", "cognito:groups": ["ADMIN"] }, scopes: [] } },
      },
    }) as never;

  it("serves GET and POST /models/catalog", async () => {
    const ops: string[] = [];
    const dto = { modelId: "vendor/model:free", name: "Free", capability: "text", enabled: true, createdAt: 100 };
    const handler = createChannelsApiHandler(
      {
        async call(_target, op) {
          ops.push(op);
          return ok(op === "channels.query.catalog" ? [dto] : dto) as never;
        },
      },
      "dev",
    );
    assert.equal((await handler(event("GET"))).statusCode, 200);
    assert.equal((await handler(event("POST", { modelId: dto.modelId, capability: "text" }))).statusCode, 200);
    assert.equal((await handler(event("POST", { modelId: dto.modelId, capability: "text", userId: "x" }))).statusCode, 400);
    assert.deepEqual(ops, ["channels.query.catalog", "channels.command.saveCatalogModel"]);
  });
});
