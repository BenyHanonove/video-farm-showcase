// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client types
import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Shared layer contract
import type { RequestContext } from "@vf/shared";

// Pitches upstream channel read
import { readChannelUpstream } from "@vf/pitches/infrastructure/ai/ai.ops";

// Production build steps and fixtures
import { buildFinalize } from "@vf/production/infrastructure/build/build.ops";
import { CHANNEL, VIDEO, makeBuildWorld, picturesFor, planAllScenes } from "@vf/testing/unit/support/buildWorld.helper";

const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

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
