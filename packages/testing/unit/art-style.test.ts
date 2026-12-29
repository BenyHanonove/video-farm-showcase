// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contract
import type { RequestContext } from "@vf/shared";

// Production build steps and fixtures
import { buildFinalize } from "@vf/videos/infrastructure/build/build.ops";
import { CHANNEL, VIDEO, makeBuildWorld, picturesFor, planAllScenes } from "@vf/testing/unit/support/buildWorld.helper";

const STYLE_ID = "01J00000000000000000000009";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

describe("the channel's art style", () => {
  const style = { basePrompt: "bold woodcut print", negativePrompt: "" };

  function world(defaultArtStyleId: string | undefined, stored: typeof style | null) {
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

  it("uses the style in scene planning and the thumbnail, with no negative prompt of its own", async () => {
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

  it("fails scene planning and finalize before any paid call when the style no longer exists", async () => {
    const w = world(STYLE_ID, null);
    for (const res of [await planAllScenes(w.deps, ctx), await buildFinalize(w.deps, { channelId: CHANNEL, videoId: VIDEO }, ctx)]) {
      assert.equal(res.ok, false);
      if (!res.ok) assert.match(res.error.message, /art style no longer exists/);
    }
    assert.equal(w.prompts.length + w.images.length, 0);
  });
});
