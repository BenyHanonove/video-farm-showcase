// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared contracts
import { EnvKey, ok, type Invoker, type JsonObject, type ModelCapability, type RequestContext } from "@vf/shared";

// Runtime CQRS client types
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// User model modules under test
import { selectModelsCommand } from "@vf/ai/application/commands/user/user.selectModels";
import { userModelsQuery } from "@vf/ai/application/queries/user/user.models";
import { SelectModelsRequestSchema } from "@vf/ai/domain/user/user.schema";
import { getUserSelection } from "@vf/ai/infrastructure/user/read.repository";
import { selectUserModels } from "@vf/ai/infrastructure/user/write.repository";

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
      for (const field of ["textModelId", "imageModelId", "speechModelId"]) {
        const value = v[`:${field}`];
        if (value !== undefined) attrs[field] = value;
      }
      return {
        Attributes: {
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
      return (await selectUserModels(client, "VF-Ai-Selection", payload as JsonObject, ctx)) as never;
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
    assert.deepEqual(res.data, { ...body, updatedAt: sent[0]!.input.ExpressionAttributeValues![":now"] });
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

  it("update sets only the chosen fields", async () => {
    const { sent, client } = fakeTable({ imageModelId: "vendor/image" });
    const input = { textModelId: "vendor/text", userId: "intruder" };
    const res = await selectUserModels(client, "VF-Ai-Selection", input, ctx);
    if (!res.ok) assert.fail(res.error.message);
    assert.equal(
      sent[0]!.input.UpdateExpression,
      "SET textModelId = :textModelId, updatedAt = :now",
    );
    assert.deepEqual(sent[0]!.input.Key, { userId: "owner-a" });
    assert.equal(res.data.imageModelId, "vendor/image");
    assert.equal("userId" in res.data, false);
  });

  it("a user with no row has no selection", async () => {
    const sent: SentCommand[] = [];
    const client: DynamoReadClient = {
      async send(cmd) {
        sent.push(cmd as object as SentCommand);
        return {};
      },
    };
    const res = await userModelsQuery(
      { call: async () => (await getUserSelection(client, "VF-Ai-Selection", ctx)) as never },
      ctx,
    );
    assert.deepEqual(res.ok && res.data, {});
    assert.deepEqual(sent[0]!.input.Key, { userId: "owner-a" });
  });

  it("an existing row is returned without userId", async () => {
    const row = { userId: "owner-a", textModelId: "vendor/text", updatedAt: 5 };
    const res = await getUserSelection({ send: async () => ({ Item: row }) }, "VF-Ai-Selection", ctx);
    assert.deepEqual(res.ok && res.data, { textModelId: "vendor/text", updatedAt: 5 });
  });
});

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createAiApiHandler } = await import("@vf/ai/api/index").finally(() => {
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
    const handler = createAiApiHandler(
      {
        async call(_target, op) {
          ops.push(op);
          return ok({}) as never;
        },
      },
      "dev",
    );
    assert.equal((await handler(event("GET"))).statusCode, 200);
    assert.equal((await handler(event("PUT", { textModelId: "vendor/text" }))).statusCode, 200);
    assert.equal((await handler(event("PUT", {}))).statusCode, 400);
    assert.equal((await handler(event("PUT", { textModelId: "a/b", hasOpenRouterKey: true }))).statusCode, 400);
    assert.deepEqual(ops, ["ai.query.userModels", "ai.command.selectModels"]);
  });
});
