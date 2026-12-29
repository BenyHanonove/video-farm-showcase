// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared layer contracts
import { err, type Invoker, type RequestContext } from "@vf/shared";

// Channel command that accepts a default style
import { updateChannelCommand } from "@vf/channels/application/commands/channel/channel.update";

// Pitches upstream channel read
import { readChannelUpstream } from "@vf/pitches/infrastructure/ai/ai.ops";

// Production build steps and fixtures
import { buildFinalize } from "@vf/production/infrastructure/build/build.ops";
import { CHANNEL, VIDEO, makeBuildWorld, picturesFor, planAllScenes } from "@vf/testing/unit/support/buildWorld.helper";

const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };
describe("a channel's default style", () => {
  it("is refused before touching the channel when it is not the caller's", async () => {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return err("NotFound", "no style") as never;
      },
    };
    const res = await updateChannelCommand(invoker, { id: CHANNEL, defaultArtStyleId: STYLE_ID, timestamp: 1 }, ctx);
    assert.equal(!res.ok && res.error.type, "NotFound");
    assert.deepEqual(calls, ["styleRead.get"]);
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
