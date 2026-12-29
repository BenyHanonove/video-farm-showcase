// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event type
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared contracts and layer helpers
import {
  ArtStyleContractSchema,
  EnvKey,
  err,
  ok,
  type Invoker,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime clients faked in this file
import type { DynamoReadClient, DynamoWriteClient, LambdaSendClient } from "@vf/runtime";

// Modules under test
import { deleteArtStyleCommand } from "@vf/styles/application/commands/artStyle/artStyle.delete";
import {
  CreateArtStyleRequestSchema,
  UpdateArtStyleRequestSchema,
  type ArtStyleDto,
} from "@vf/styles/domain/artStyle/artStyle.schema";
import { getArtStyle, listArtStyles } from "@vf/styles/infrastructure/artStyle/read.repository";
import { deleteArtStyle, putArtStyle, updateArtStyle } from "@vf/styles/infrastructure/artStyle/write.repository";
import { countChannelsByStyle } from "@vf/styles/infrastructure/channel/channel.ops";

// Load the composition roots with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const restoreStage = () => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
};
const { createStylesInternalHandler } = await import("@vf/styles/internal/internal.handler");
const { createStylesApiHandler } = await import("@vf/styles/api/index");
restoreStage();

const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };
const record = {
  owner: "owner-1",
  id: STYLE_ID,
  name: "Woodcut",
  basePrompt: "bold woodcut print",
  negativePrompt: "photo",
  palette: ["#0b132b"],
  aspectRatio: "9:16" as const,
  createdAt: 1000,
  timestamp: 2000,
  lastEditor: "api" as const,
};

interface SentInput {
  Item?: Record<string, string | number | string[]>;
  Key?: Record<string, string>;
  UpdateExpression?: string;
  ConditionExpression?: string;
}

// Table that holds the one record, readable only under its own key
function clients(item: typeof record | undefined) {
  const sent: SentInput[] = [];
  const readClient: DynamoReadClient = {
    async send(cmd) {
      const key = (cmd as object as { input: { Key?: { owner: string } } }).input.Key;
      const found = item && (!key || key.owner === item.owner) ? item : undefined;
      return { Item: found, Items: found ? [found] : [] };
    },
  };
  const writeClient: DynamoWriteClient = {
    async send(cmd) {
      sent.push((cmd as object as { input: SentInput }).input);
      return { Attributes: item };
    },
  };
  return { sent, readClient, writeClient };
}

describe("art style repositories", () => {
  it("creates a style under the caller and never exposes owner or lastEditor", async () => {
    const { sent, writeClient } = clients(undefined);
    const res = await putArtStyle(writeClient, "styles", { name: "Woodcut", basePrompt: "bold woodcut print" }, ctx);
    assert.equal(res.ok, true);
    assert.equal(sent[0]!.Item?.owner, "owner-1");
    if (res.ok) assert.equal("owner" in res.data || "lastEditor" in res.data, false);
  });

  it("stores an empty palette and 16:9 when the request has neither", async () => {
    const { sent, writeClient } = clients(undefined);
    const input = CreateArtStyleRequestSchema.parse({ name: "Woodcut", basePrompt: "bold" });
    const res = await putArtStyle(writeClient, "styles", input, ctx);
    assert.deepEqual(sent[0]!.Item?.palette, []);
    assert.equal(sent[0]!.Item?.aspectRatio, "16:9");
    assert.deepEqual(res.ok && [res.data.palette, res.data.aspectRatio], [[], "16:9"]);
  });

  it("accepts at most 8 #RRGGBB colors and the three aspect ratios", () => {
    const base = { name: "Woodcut", basePrompt: "bold" };
    const valid = (extra: object) => CreateArtStyleRequestSchema.safeParse({ ...base, ...extra }).success;
    assert.equal(valid({ palette: Array(8).fill("#aAbB09"), aspectRatio: "1:1" }), true);
    assert.equal(valid({ palette: Array(9).fill("#000000") }), false);
    assert.equal(valid({ palette: ["red"] }), false);
    assert.equal(valid({ aspectRatio: "4:3" }), false);
    assert.equal(UpdateArtStyleRequestSchema.safeParse({ palette: [], timestamp: 1 }).success, true);
    assert.equal(UpdateArtStyleRequestSchema.safeParse({ aspectRatio: "9:16", timestamp: 1 }).success, true);
  });

  it("reads and lists only the DTO; a missing or foreign id is NotFound", async () => {
    const found = clients(record);
    const list = await listArtStyles(found.readClient, "styles", ctx);
    assert.deepEqual(list.ok && list.data.map((s) => [s.name, s.palette, s.aspectRatio]), [["Woodcut", ["#0b132b"], "9:16"]]);
    const foreign = await getArtStyle(found.readClient, "styles", STYLE_ID, { ...ctx, ownerId: "owner-2" });
    assert.equal(!foreign.ok && foreign.error.type, "NotFound");
  });

  it("updates with the current timestamp, clears the negative prompt on null and refuses a stale one", async () => {
    const { sent, readClient, writeClient } = clients(record);
    const input = { id: STYLE_ID, name: "Ink", negativePrompt: null, palette: ["#ffffff"], aspectRatio: "1:1" as const, timestamp: 2000 };
    const res = await updateArtStyle(writeClient, readClient, "styles", input, ctx);
    assert.equal(res.ok, true);
    assert.match(sent[0]!.UpdateExpression ?? "", /REMOVE negativePrompt/);
    assert.match(sent[0]!.UpdateExpression ?? "", /#palette = :palette, #aspectRatio = :aspectRatio/);
    assert.match(sent[0]!.ConditionExpression ?? "", /#ts = :expectedTs/);
    const stale = await updateArtStyle(writeClient, readClient, "styles", { id: STYLE_ID, name: "Ink", timestamp: 1 }, ctx);
    assert.equal(!stale.ok && stale.error.type, "Conflict");
    assert.equal(sent.length, 1);
  });

  it("deletes by the caller's key", async () => {
    const { sent, writeClient } = clients(record);
    const res = await deleteArtStyle(writeClient, "styles", { id: STYLE_ID }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(sent[0]!.Key, { owner: "owner-1", id: STYLE_ID });
  });
});

// channels-internal answering one fixed reply
function channels(reply: JsonValue | object, functionError?: string) {
  const sent: Array<{ fn: string; request: { op: string; payload: JsonValue; ctx: { ownerId: string } } }> = [];
  const client = {
    async send(cmd: { input: { FunctionName: string; Payload: Uint8Array } }) {
      sent.push({ fn: cmd.input.FunctionName, request: JSON.parse(new TextDecoder().decode(cmd.input.Payload)) });
      return { FunctionError: functionError, Payload: new TextEncoder().encode(JSON.stringify(reply)) };
    },
  } as object as LambdaSendClient;
  return { client, sent };
}

describe("channel count", () => {
  it("asks channels-internal for the caller's count", async () => {
    const c = channels(ok({ count: 3 }));
    const res = await countChannelsByStyle(c.client, "dev", STYLE_ID, ctx);
    assert.deepEqual(res, ok({ count: 3 }));
    assert.equal(c.sent[0]!.fn, "vf-dev-channels-internal");
    assert.equal(c.sent[0]!.request.op, "channel.countByArtStyle");
    assert.deepEqual(c.sent[0]!.request.payload, { artStyleId: STYLE_ID });
    assert.equal(c.sent[0]!.request.ctx.ownerId, "owner-1");
  });
});

describe("art style delete", () => {
  // The command over the real repositories and the real channels client
  async function remove(channelsClient: LambdaSendClient, ownerId = "owner-1") {
    const db = clients(record);
    const invoker: Invoker = {
      async call(_target, op, payload, callCtx) {
        const { id } = payload as { id: string };
        if (op === "artStyleRead.get") return (await getArtStyle(db.readClient, "styles", id, callCtx)) as never;
        if (op === "channelRead.countByArtStyle") return (await countChannelsByStyle(channelsClient, "dev", id, callCtx)) as never;
        assert.equal(op, "artStyleRepo.delete");
        return (await deleteArtStyle(db.writeClient, "styles", { id }, callCtx)) as never;
      },
    };
    const res = await deleteArtStyleCommand(invoker, { id: STYLE_ID }, { ...ctx, ownerId });
    return { res, deletes: db.sent.length };
  }

  it("keeps a style that channels use and names the count", async () => {
    const two = await remove(channels(ok({ count: 2 })).client);
    assert.deepEqual(two.res, err("Conflict", "This style is used by 2 channels"));
    assert.equal(two.deletes, 0);
    const one = await remove(channels(ok({ count: 1 })).client);
    assert.equal(!one.res.ok && one.res.error.message, "This style is used by 1 channel");
  });

  it("keeps the style when the count cannot be read", async () => {
    for (const client of [
      channels(err("Upstream", "down")).client,
      channels({ errorMessage: "boom" }, "Unhandled").client,
      channels(ok({ total: 0 })).client,
    ]) {
      const { res, deletes } = await remove(client);
      assert.equal(res.ok, false);
      assert.equal(deletes, 0);
    }
  });

  it("deletes an unused style", async () => {
    const { res, deletes } = await remove(channels(ok({ count: 0 })).client);
    assert.deepEqual(res, ok({ deleted: true }));
    assert.equal(deletes, 1);
  });

  it("answers NotFound for someone else's style without asking channels", async () => {
    const c = channels(ok({ count: 0 }));
    const { res, deletes } = await remove(c.client, "owner-2");
    assert.equal(!res.ok && res.error.type, "NotFound");
    assert.equal(deletes, 0);
    assert.equal(c.sent.length, 0);
  });
});

describe("style.get for other services", () => {
  const handler = createStylesInternalHandler({ client: clients(record).readClient, table: "styles" });
  const call = async (payload: JsonValue, ownerId = "owner-1", op = "style.get") =>
    (await handler({ op, payload, ctx: { ...ctx, ownerId } })) as LayerResponse<object>;

  it("returns exactly the contract", async () => {
    const res = await call({ id: STYLE_ID });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(ArtStyleContractSchema.parse(res.data), {
        id: STYLE_ID,
        name: "Woodcut",
        basePrompt: "bold woodcut print",
        negativePrompt: "photo",
        palette: ["#0b132b"],
        aspectRatio: "9:16",
      });
    }
  });

  it("is NotFound for another owner and Validation for a bad id", async () => {
    const foreign = await call({ id: STYLE_ID }, "owner-2");
    assert.equal(!foreign.ok && foreign.error.type, "NotFound");
    const bad = await call({ id: "x" });
    assert.equal(!bad.ok && bad.error.type, "Validation");
  });

  it("offers no other op", async () => {
    for (const op of ["artStyleRepo.delete", "artStyleRead.list"]) {
      assert.equal((await call({ id: STYLE_ID }, "owner-1", op)).ok, false, op);
    }
  });
});

// HTTP API v2 event of a signed-in admin
function event(method: string, path: string, body?: JsonValue): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
      requestId: "req-1",
      authorizer: { jwt: { claims: { sub: "owner-1", "cognito:groups": ["ADMIN"] }, scopes: [] } },
    },
  } as object as APIGatewayProxyEventV2WithJWTAuthorizer;
}

describe("art style routes", () => {
  const style: ArtStyleDto = {
    id: STYLE_ID,
    name: "Woodcut",
    basePrompt: "bold",
    palette: [],
    aspectRatio: "16:9",
    createdAt: 1,
    timestamp: 1,
  };

  it("routes create, list, update and delete", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        if (op === "styles.query.artStyles") return ok([style]) as never;
        return ok(op === "styles.command.deleteArtStyle" ? { deleted: true } : style) as never;
      },
    };
    const handler = createStylesApiHandler(invoker, "dev");
    const status = async (method: string, path: string, body?: JsonValue) => (await handler(event(method, path, body))).statusCode;
    assert.equal(await status("POST", "/art-styles", { name: "Woodcut", basePrompt: "bold" }), 201);
    assert.equal(await status("GET", "/art-styles"), 200);
    assert.equal(await status("PATCH", `/art-styles/${STYLE_ID}`, { name: "Ink", timestamp: 1 }), 200);
    assert.equal(await status("DELETE", `/art-styles/${STYLE_ID}`), 200);
    assert.deepEqual(calls, [
      "styles.command.createArtStyle",
      "styles.query.artStyles",
      "styles.command.updateArtStyle",
      "styles.command.deleteArtStyle",
    ]);
    assert.equal(await status("POST", "/art-styles", { name: "x" }), 400);
    assert.equal(await status("PATCH", `/art-styles/${STYLE_ID}`, { timestamp: 1 }), 400);
  });
});
