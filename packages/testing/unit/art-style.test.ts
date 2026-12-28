// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared layer contracts and runtime client types
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Art style repositories, commands and query under test
import { getArtStyle, listArtStyles } from "@vf/channels/infrastructure/artStyle/read.repository";
import { deleteArtStyle, putArtStyle, updateArtStyle } from "@vf/channels/infrastructure/artStyle/write.repository";
import { deleteArtStyleCommand } from "@vf/channels/application/commands/artStyle/artStyle.delete";
import { updateChannelCommand } from "@vf/channels/application/commands/channel/channel.update";

// Pitches upstream channel read
import { readChannelUpstream } from "@vf/pitches/infrastructure/ai/ai.ops";

// Production build steps and fixtures
import { buildFinalize } from "@vf/production/infrastructure/build/build.ops";
import { CHANNEL, VIDEO, makeBuildWorld, picturesFor, planAllScenes } from "@vf/testing/unit/support/buildWorld.helper";

const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };
const record = {
  owner: "owner-1",
  id: STYLE_ID,
  name: "Woodcut",
  basePrompt: "bold woodcut print",
  negativePrompt: "photo",
  createdAt: 1000,
  timestamp: 2000,
  lastEditor: "api" as const,
};

interface SentInput {
  Item?: Record<string, string | number>;
  Key?: Record<string, string>;
  UpdateExpression?: string;
  ConditionExpression?: string;
}

function clients(item: typeof record | undefined) {
  const sent: SentInput[] = [];
  const readClient: DynamoReadClient = {
    async send() {
      return { Item: item, Items: item ? [item] : [] };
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
    const res = await putArtStyle(writeClient, "VF-ArtStyle", { name: "Woodcut", basePrompt: "bold woodcut print" }, ctx);
    assert.equal(res.ok, true);
    assert.equal(sent[0]!.Item?.owner, "owner-1");
    if (res.ok) assert.equal("owner" in res.data || "lastEditor" in res.data, false);
  });

  it("reads and lists only the DTO; a missing or foreign id is NotFound", async () => {
    const found = clients(record);
    const list = await listArtStyles(found.readClient, "VF-ArtStyle", ctx);
    assert.deepEqual(list.ok && list.data.map((s) => s.name), ["Woodcut"]);
    const none = await getArtStyle(clients(undefined).readClient, "VF-ArtStyle", STYLE_ID, ctx);
    assert.equal(!none.ok && none.error.type, "NotFound");
  });

  it("updates with the current timestamp, clears the negative prompt on null and refuses a stale one", async () => {
    const { sent, readClient, writeClient } = clients(record);
    const res = await updateArtStyle(writeClient, readClient, "VF-ArtStyle", { id: STYLE_ID, name: "Ink", negativePrompt: null, timestamp: 2000 }, ctx);
    assert.equal(res.ok, true);
    assert.match(sent[0]!.UpdateExpression ?? "", /REMOVE negativePrompt/);
    assert.match(sent[0]!.ConditionExpression ?? "", /#ts = :expectedTs/);
    const stale = await updateArtStyle(writeClient, readClient, "VF-ArtStyle", { id: STYLE_ID, name: "Ink", timestamp: 1 }, ctx);
    assert.equal(!stale.ok && stale.error.type, "Conflict");
    assert.equal(sent.length, 1);
  });

  it("deletes by the caller's key", async () => {
    const { sent, writeClient } = clients(record);
    const res = await deleteArtStyle(writeClient, "VF-ArtStyle", { id: STYLE_ID }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(sent[0]!.Key, { owner: "owner-1", id: STYLE_ID });
  });
});

describe("art style commands", () => {
  function invoker(calls: string[], channels: Array<{ name: string; status: string; defaultArtStyleId?: string }>, found = true): Invoker {
    return {
      async call(_target, op, payload) {
        calls.push(op);
        if (op === "artStyleRead.get") return (found ? ok(record) : err("NotFound", "no style")) as never;
        if (op === "channelRepo.list") {
          const archived = (payload as { archived?: boolean }).archived === true;
          return ok(channels.filter((c) => (c.status === "archived") === archived)) as never;
        }
        return ok({}) as never;
      },
    };
  }

  it("refuses to delete a style in use and names every channel, archived ones too", async () => {
    const calls: string[] = [];
    const res = await deleteArtStyleCommand(
      invoker(calls, [
        { name: "Space", status: "active", defaultArtStyleId: STYLE_ID },
        { name: "Old", status: "archived", defaultArtStyleId: STYLE_ID },
        { name: "Other", status: "active" },
      ]),
      { id: STYLE_ID },
      ctx,
    );
    assert.equal(!res.ok && res.error.type, "Conflict");
    if (!res.ok) assert.equal(res.error.message, "Art style is used by: Space, Old");
    assert.equal(calls.includes("artStyleRepo.delete"), false);
  });

  it("deletes an unused style and returns NotFound for someone else's", async () => {
    const calls: string[] = [];
    assert.equal((await deleteArtStyleCommand(invoker(calls, []), { id: STYLE_ID }, ctx)).ok, true);
    assert.equal(calls.at(-1), "artStyleRepo.delete");
    const other = await deleteArtStyleCommand(invoker([], [], false), { id: STYLE_ID }, ctx);
    assert.equal(!other.ok && other.error.type, "NotFound");
  });

  it("refuses a default style that is not the caller's before touching the channel", async () => {
    const calls: string[] = [];
    const res = await updateChannelCommand(invoker(calls, [], false), { id: CHANNEL, defaultArtStyleId: STYLE_ID, timestamp: 1 }, ctx);
    assert.equal(!res.ok && res.error.type, "NotFound");
    assert.deepEqual(calls, ["artStyleRead.get"]);
  });
});

describe("the channel's default style replaces the bible's", () => {
  const style = { basePrompt: "bold woodcut print" };

  function world(defaultArtStyleId: string | undefined, stored: typeof style | undefined) {
    return makeBuildWorld({
      defaultArtStyleId,
      style: stored,
      chat: (task, messages) =>
        task === "scenes" ? picturesFor(messages) : JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "BIG" }),
      s3: {
        [`work/${CHANNEL}/${VIDEO}/script.json`]: JSON.stringify({ hook: "A probe fell silent.", body: "Engineers waited all night." }),
        [`work/${CHANNEL}/${VIDEO}/scenes.json`]: "[]",
      },
    });
  }

  it("uses the style in scene planning and the thumbnail, without the bible's negative prompt", async () => {
    const w = world(STYLE_ID, style);
    const planned = await planAllScenes(w.deps, ctx);
    assert.equal(planned.ok, true);
    if (planned.ok && !planned.data.pending) {
      assert.equal(planned.data.basePrompt, "bold woodcut print");
      assert.equal(planned.data.negativePrompt, "");
    }
    assert.equal((await buildFinalize(w.deps, { channelId: CHANNEL, videoId: VIDEO }, ctx)).ok, true);
    assert.ok((w.images[0] ?? "").startsWith("bold woodcut print"));
  });

  it("falls back to the bible when the style id no longer resolves", async () => {
    const w = world(STYLE_ID, undefined);
    const planned = await planAllScenes(w.deps, ctx);
    assert.equal(planned.ok && !planned.data.pending && planned.data.basePrompt, "editorial ink illustration");
    assert.equal(planned.ok && !planned.data.pending && planned.data.negativePrompt, "watermark");
  });

  it("pitches see the style in the bible they read", async () => {
    const channel = { status: "active", defaultArtStyleId: STYLE_ID, bible: { artStyle: { basePrompt: "old", negativePrompt: "x" } } };
    const doc = {
      async send(cmd: object) {
        const table = (cmd as { input: { TableName: string } }).input.TableName;
        return { Item: table === "styles" ? style : channel };
      },
    } as object as DynamoDBDocumentClient;
    const res = await readChannelUpstream(doc, "channels", "styles", CHANNEL, ctx);
    const bible = res.ok ? (res.data as typeof channel).bible : undefined;
    assert.deepEqual(bible?.artStyle, { basePrompt: "bold woodcut print", negativePrompt: "" });
  });
});
