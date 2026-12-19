// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts and error helpers
import { err, ok, type Invoker, type LayerTarget, type RequestContext } from "@vf/shared";

// Application use cases under test
import { createChannelUseCase, listChannelsUseCase } from "@vf/channels/application/use-cases";

const ctx: RequestContext = {
  requestId: "req-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("channels application use cases", () => {
  it("calls domain validate then infrastructure put on create", async () => {
    const calls: Array<{ target: LayerTarget; op: string }> = [];
    const fakeInvoker: Invoker = {
      async call(target, op) {
        calls.push({ target, op });
        if (op === "channel.validateCreate") {
          return ok({
            name: "Lost Probes",
            nicheSeed: "space",
            language: "en",
            nameKey: "name#lost probes",
          }) as never;
        }
        if (op === "channelRepo.put") {
          return ok({
            id: "01J00000000000000000000001",
            name: "Lost Probes",
            language: "en",
            nicheSeed: "space",
            status: "draft",
            bibleStatus: "none",
            youtubeLinked: false,
            createdAt: 100,
            timestamp: 100,
          }) as never;
        }
        return err("Validation", "Unexpected op");
      },
    };

    const res = await createChannelUseCase(fakeInvoker, { name: "Lost Probes", nicheSeed: "space" }, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [
      { target: "domain", op: "channel.validateCreate" },
      { target: "infrastructure", op: "channelRepo.put" },
    ]);
  });

  it("stops before infrastructure if domain validation fails", async () => {
    const calls: string[] = [];
    const fakeInvoker: Invoker = {
      async call(_target, op) {
        calls.push(op);
        return err("Validation", "name is required");
      },
    };

    const res = await createChannelUseCase(fakeInvoker, { name: "", nicheSeed: "space" }, ctx);
    assert.equal(res.ok, false);
    assert.deepEqual(calls, ["channel.validateCreate"]);
  });

  it("delegates listChannels to infrastructure channelRepo.list", async () => {
    const calls: Array<{ target: LayerTarget; op: string }> = [];
    const fakeInvoker: Invoker = {
      async call(target, op) {
        calls.push({ target, op });
        return ok([]) as never;
      },
    };

    const res = await listChannelsUseCase(fakeInvoker, ctx);
    assert.equal(res.ok, true);
    assert.deepEqual(calls, [{ target: "infrastructure", op: "channelRepo.list" }]);
  });
});
