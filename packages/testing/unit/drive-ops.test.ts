// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Drive fixture helper under test
import { uploadFromS3Fixture } from "@vf/production/infrastructure/drive/drive.ops";

const VALID_CHANNEL_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const VALID_VIDEO_ID = "01ARZ3NDEKTSV4RRFFQ69G5FB0";

describe("drive fixture ops (H5 T14)", () => {
  it("rejects invalid channelId or videoId with Validation before interpolating", async () => {
    const badChannel = await uploadFromS3Fixture({ channelId: "a/b", videoId: VALID_VIDEO_ID }, "dev");
    assert.equal(badChannel.ok, false);
    if (!badChannel.ok) assert.equal(badChannel.error.type, "Validation");

    const badVideo = await uploadFromS3Fixture({ channelId: VALID_CHANNEL_ID, videoId: "x" }, "dev");
    assert.equal(badVideo.ok, false);
    if (!badVideo.ok) assert.equal(badVideo.error.type, "Validation");
  });

  it("returns fixture links for valid ULIDs on dev", async () => {
    const res = await uploadFromS3Fixture({ channelId: VALID_CHANNEL_ID, videoId: VALID_VIDEO_ID }, "dev");
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.data.source, "fixture");
    assert.equal(res.data.folderId, `mock-folder-${VALID_CHANNEL_ID}`);
    assert.equal(res.data.fileId, `mock-file-${VALID_VIDEO_ID}`);
  });
});
