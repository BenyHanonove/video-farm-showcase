// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB and SSM commands recognised by the fakes
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { GetParameterCommand } from "@aws-sdk/client-ssm";

// Code under test
import { assertWithinCap, recordStepCost, resetCostCapCache, type BuildDeps } from "@vf/production/infrastructure/build/build.ops";
import { DEFAULT_VIDEO_MAX_USD, DEFAULT_VIDEO_MAX_USD_CLIPS, parseVideoMaxUsd, toVideoDto, usageUsd, type VideoRecord } from "@vf/production/domain/video.domain";

function makeDeps(opts: { costs?: Record<string, { usd: number }>; cap?: string } = {}) {
  const sent: object[] = [];
  const deps = {
    doc: {
      async send(cmd: object) {
        sent.push(cmd);
        if (cmd instanceof GetCommand) return { Item: { costs: opts.costs ?? {} } };
        return {};
      },
    },
    ssm: {
      async send(cmd: object) {
        if (cmd instanceof GetParameterCommand) {
          if (opts.cap === undefined) throw Object.assign(new Error("none"), { name: "ParameterNotFound" });
          return { Parameter: { Value: opts.cap } };
        }
        return {};
      },
    },
    stage: "dev",
    videoTable: "T",
  } as object as BuildDeps;
  return { deps, sent };
}

describe("atomic cost ledger (H5 T5)", () => {
  beforeEach(() => resetCostCapCache());

  it("recordStepCost is one UpdateCommand with a per-key map write and no read", async () => {
    const { deps, sent } = makeDeps();
    await recordStepCost(deps, { channelId: "C", videoId: "V", step: "image", key: "work/C/V/assets/001-ab.png", usd: 0.1 });
    assert.equal(sent.length, 1);
    const cmd = sent[0] as UpdateCommand;
    assert.ok(cmd instanceof UpdateCommand);
    assert.match(cmd.input.UpdateExpression ?? "", /SET #costs\.#k = :entry/);
    assert.equal(cmd.input.ExpressionAttributeNames?.["#k"], "work/C/V/assets/001-ab.png");
  });

  it("parallel writes for different keys do not share a chain", async () => {
    const { deps, sent } = makeDeps();
    await Promise.all([
      recordStepCost(deps, { channelId: "C", videoId: "V", step: "image", key: "a", usd: 1 }),
      recordStepCost(deps, { channelId: "C", videoId: "V", step: "image", key: "b", usd: 1 }),
    ]);
    assert.equal(sent.length, 2);
  });

  it("usageUsd uses the provider value or flags an estimate", () => {
    assert.deepEqual(usageUsd({}, "image"), { usd: 0.08, estimated: true });
    assert.deepEqual(usageUsd({ usd: 0.01 }, "chat"), { usd: 0.01, estimated: false });
    assert.equal(usageUsd({ usd: Number.NaN }, "chat").estimated, true);
    assert.equal(usageUsd({ usd: -1 }, "speech").estimated, true);
  });

  it("estimates voice cost by characters when the provider reports none", () => {
    assert.deepEqual(usageUsd({ chars: 200 }, "speech"), { usd: 0.004, estimated: true });
    assert.deepEqual(usageUsd({}, "speech"), { usd: 0.03, estimated: true });
    assert.deepEqual(usageUsd({ usd: 0.01, chars: 200 }, "speech"), { usd: 0.01, estimated: false });
  });

  it("the default cap is $8 and the clip cap stays $20", () => {
    assert.equal(DEFAULT_VIDEO_MAX_USD, 8);
    assert.equal(DEFAULT_VIDEO_MAX_USD_CLIPS, 20);
  });

  it("assertWithinCap rejects at the cap and allows below it", async () => {
    const at = makeDeps({ costs: { a: { usd: 5 }, b: { usd: 3 } } });
    const res = await assertWithinCap(at.deps, "C", "V");
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Policy");
    resetCostCapCache();
    const below = makeDeps({ costs: { a: { usd: 7.99 } } });
    assert.equal((await assertWithinCap(below.deps, "C", "V")).ok, true);
  });

  it("invalid SSM cap values fall back to the default and a valid one is used", async () => {
    assert.equal(parseVideoMaxUsd("abc"), DEFAULT_VIDEO_MAX_USD);
    assert.equal(parseVideoMaxUsd("-1"), DEFAULT_VIDEO_MAX_USD);
    assert.equal(parseVideoMaxUsd(undefined), DEFAULT_VIDEO_MAX_USD);
    assert.equal(parseVideoMaxUsd("2.5"), 2.5);
    const { deps } = makeDeps({ costs: { a: { usd: 3 } }, cap: "2.5" });
    assert.equal((await assertWithinCap(deps, "C", "V")).ok, false);
  });

  it("toVideoDto merges the costs map into costEntries and totals them", () => {
    const record = {
      owner: "o", channelId: "C", id: "V", pitchId: "V", status: "queued", steps: {}, reviewComments: [], createdAt: 1, timestamp: 1, lastEditor: "workflow",
      costs: {
        a: { step: "s", provider: "p", model: "m", usd: 0.25, units: 1, key: "a" },
        b: { step: "s", provider: "p", model: "m", usd: 0.5, units: 1, key: "b", estimated: true },
      },
    } as VideoRecord;
    const dto = toVideoDto(record);
    assert.equal(dto.costEntries.length, 2);
    assert.equal(dto.totalCostUsd, 0.75);
  });
});
