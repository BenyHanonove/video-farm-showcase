// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared contracts
import { EnvKey, ok, type Invoker, type JsonObject, type ModelCapability, type RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// User model modules under test
import { selectModelsCommand } from "@vf/channels/application/commands/user/user.selectModels";
import { userModelsQuery } from "@vf/channels/application/queries/user/user.models";
import { SelectModelsRequestSchema, UserSettingsDtoSchema } from "@vf/channels/domain/user/user.schema";
import { getUserSettings } from "@vf/channels/infrastructure/user/read.repository";
import { selectUserModels } from "@vf/channels/infrastructure/user/write.repository";

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-a", stage: "dev" };

interface SentCommand {
  input: {
    Key?: Record<string, string>;
    UpdateExpression?: string;
    ExpressionAttributeValues?: Record<string, string | number | boolean>;
  };
}

const entry = (capability: ModelCapability, enabled = true) => ({
  modelId: `vendor/${capability}`,
  name: capability,
  capability,
  enabled,
  createdAt: 100,
});

// Write client that emulates the SET update on an optional existing row
function fakeTable(existing: JsonObject = {}) {
  const sent: SentCommand[] = [];
  const client: DynamoWriteClient = {
    async send(cmd) {
      const c = cmd as object as SentCommand;
      sent.push(c);
      const v = c.input.ExpressionAttributeValues!;
      const attrs: Record<string, string | number | boolean> = {};
      for (const field of ["textModelId", "imageModelId", "speechModelId", "speechVoice"]) {
        const value = v[`:${field}`];
        if (value !== undefined) attrs[field] = value;
      }
      return {
        Attributes: {
          hasOpenRouterKey: v[":noKey"]!,
          ...existing,
          ...c.input.Key,
          ...attrs,
          updatedAt: v[":now"]!,
        },
      };
    },
  };
  return { sent, client };
}

// Invoker wiring the catalog lookup and the real settings write
function invoker(catalog: ReturnType<typeof entry>[], calls: string[] = [], client = fakeTable().client): Invoker {
  return {
    async call(_target, op, payload) {
      calls.push(op);
      if (op === "catalogRead.get") {
        const { modelId } = payload as { modelId: string };
        return ok(catalog.find((m) => m.modelId === modelId) ?? null) as never;
      }
      return (await selectUserModels(client, "VF-UserSettings", payload as JsonObject, ctx)) as never;
    },
  };
}

async function assertRejected(catalog: ReturnType<typeof entry>[], body: JsonObject) {
  const calls: string[] = [];
  const res = await selectModelsCommand(invoker(catalog, calls), body, ctx);
  assert.equal(!res.ok && res.error.type, "Validation");
  assert.equal(calls.includes("userRepo.selectModels"), false);
}

describe("user model selection", () => {
  it("selecting a catalog model of the matching capability saves it", async () => {
    const { sent, client } = fakeTable();
    const catalog = [entry("text"), entry("image"), entry("speech")];
    const body = { textModelId: "vendor/text", imageModelId: "vendor/image", speechModelId: "vendor/speech" };
    const res = await selectModelsCommand(invoker(catalog, [], client), body, ctx);
    if (!res.ok) assert.fail(res.error.message);
    assert.deepEqual(sent[0]!.input.Key, { userId: "owner-a" });
    assert.deepEqual(res.data, { ...body, hasOpenRouterKey: false, updatedAt: sent[0]!.input.ExpressionAttributeValues![":now"] });
  });

  it("a speech voice can be saved on its own", async () => {
    const { client } = fakeTable({ speechModelId: "vendor/speech" });
    const res = await selectModelsCommand(invoker([], [], client), { speechVoice: "Dennis" }, ctx);
    if (!res.ok) assert.fail(res.error.message);
    const dto = UserSettingsDtoSchema.parse(res.data);
    assert.equal(dto.speechVoice, "Dennis");
    assert.equal(dto.speechModelId, "vendor/speech");
    assert.equal(SelectModelsRequestSchema.safeParse({ speechVoice: "x".repeat(201) }).success, false);
  });

  it("model not in the caller's catalog returns Validation", async () => {
    await assertRejected([entry("text")], { textModelId: "vendor/unknown" });
    await assertRejected([entry("text")], { textModelId: "vendor/text", imageModelId: "vendor/unknown" });
  });

  it("disabled model returns Validation", async () => {
    await assertRejected([entry("text", false)], { textModelId: "vendor/text" });
  });

  it("a video model is selected by id and cannot serve as an image model", async () => {
    const catalog = [entry("video")];
    const id = catalog[0]!.modelId;
    const saved = await selectModelsCommand(invoker(catalog), { videoModelId: id }, ctx);
    assert.equal(saved.ok, true);
    const wrong = await selectModelsCommand(invoker(catalog), { imageModelId: id }, ctx);
    assert.equal(!wrong.ok && wrong.error.type, "Validation");
  });

  it("image model as speechModelId returns Validation", async () => {
    await assertRejected([entry("image")], { speechModelId: "vendor/image" });
  });

  it("empty body is rejected", async () => {
    assert.equal(SelectModelsRequestSchema.safeParse({}).success, false);
    assert.equal(SelectModelsRequestSchema.safeParse({ textModelId: "a/b", userId: "x" }).success, false);
    await assertRejected([], {});
  });

  it("update sets only the chosen fields and never overwrites hasOpenRouterKey", async () => {
    const { sent, client } = fakeTable({ hasOpenRouterKey: true, imageModelId: "vendor/image" });
    const input = { textModelId: "vendor/text", userId: "intruder" };
    const res = await selectUserModels(client, "VF-UserSettings", input, ctx);
    if (!res.ok) assert.fail(res.error.message);
    assert.equal(
      sent[0]!.input.UpdateExpression,
      "SET textModelId = :textModelId, hasOpenRouterKey = if_not_exists(hasOpenRouterKey, :noKey), updatedAt = :now",
    );
    assert.deepEqual(sent[0]!.input.Key, { userId: "owner-a" });
    assert.equal(res.data.hasOpenRouterKey, true);
    assert.equal(res.data.imageModelId, "vendor/image");
    assert.equal("userId" in res.data, false);
  });

  it("a user with no row gets hasOpenRouterKey false", async () => {
    const sent: SentCommand[] = [];
    const client: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as SentCommand);
        return {};
      },
    };
    const res = await userModelsQuery(
      { call: async () => (await getUserSettings(client, "VF-UserSettings", ctx)) as never },
      ctx,
    );
    assert.deepEqual(res.ok && res.data, { hasOpenRouterKey: false });
    assert.deepEqual(sent[0]!.input.Key, { userId: "owner-a" });
  });

  it("an existing row is returned without userId", async () => {
    const row = { userId: "owner-a", textModelId: "vendor/text", hasOpenRouterKey: true, updatedAt: 5 };
    const res = await getUserSettings({ send: async () => ({ Item: row }) }, "VF-UserSettings", ctx);
    assert.deepEqual(res.ok && res.data, { textModelId: "vendor/text", hasOpenRouterKey: true, updatedAt: 5 });
  });

  it("the Drive link date stays out of the answer", async () => {
    const row = { userId: "owner-a", hasOpenRouterKey: false, updatedAt: 1, driveLinkedAt: 5 };
    const res = await getUserSettings({ send: async () => ({ Item: row }) }, "VF-UserSettings", ctx);
    assert.deepEqual(res, ok({ hasOpenRouterKey: false, updatedAt: 1 }));
  });
});

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createChannelsApiHandler } = await import("@vf/channels/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

describe("user model routes", () => {
  const event = (method: string, body?: JsonObject) =>
    ({
      rawPath: "/me/models",
      headers: {},
      body: body ? JSON.stringify(body) : undefined,
      requestContext: {
        requestId: "req-1",
        http: { method, path: "/me/models" },
        authorizer: { jwt: { claims: { sub: "owner-a", "cognito:groups": ["ADMIN"] }, scopes: [] } },
      },
    }) as never;

  it("serves GET and PUT /me/models", async () => {
    const ops: string[] = [];
    const handler = createChannelsApiHandler(
      {
        async call(_target, op) {
          ops.push(op);
          return ok({ hasOpenRouterKey: false }) as never;
        },
      },
      "dev",
    );
    assert.equal((await handler(event("GET"))).statusCode, 200);
    assert.equal((await handler(event("PUT", { textModelId: "vendor/text" }))).statusCode, 200);
    assert.equal((await handler(event("PUT", {}))).statusCode, 400);
    assert.equal((await handler(event("PUT", { textModelId: "a/b", hasOpenRouterKey: true }))).statusCode, 400);
    assert.deepEqual(ops, ["channels.query.userModels", "channels.command.selectModels"]);
  });
});
