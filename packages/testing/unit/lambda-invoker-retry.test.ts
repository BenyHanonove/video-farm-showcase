// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Runtime invoker and shared contract types
import { LambdaInvoker, NON_IDEMPOTENT_OPS } from "@vf/runtime";
import { ok, type RequestContext } from "@vf/shared";

const ctx: RequestContext = {
  requestId: "req-retry-1",
  ownerId: "user-1",
  stage: "dev",
};

const arns = {
  application: "arn:aws:lambda:eu-west-1:123:function:app",
  infrastructure: "arn:aws:lambda:eu-west-1:123:function:infra",
  domain: "arn:aws:lambda:eu-west-1:123:function:domain",
};

describe("LambdaInvoker retry & timeout", () => {
  it("invoker does not retry a non-idempotent op", async () => {
    assert.ok(NON_IDEMPOTENT_OPS.has("workflow.start"));
    assert.ok(NON_IDEMPOTENT_OPS.has("videoRepo.createQueued"));

    let calls = 0;
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (() => true) as typeof process.stderr.write;

    try {
      const invoker = new LambdaInvoker(
        {
          send: async () => {
            calls += 1;
            const e = new Error("Rate exceeded");
            e.name = "ThrottlingException";
            throw e;
          },
        },
        arns,
        {
          maxAttempts: 3,
          baseDelayMs: 1,
          maxDelayMs: 10,
          sleep: async () => {},
        },
      );

      const res = await invoker.call("infrastructure", "workflow.start", { videoId: "v1" }, ctx);
      assert.equal(calls, 1);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.type, "Upstream");
      }
    } finally {
      process.stderr.write = origWrite;
    }
  });

  it("invoker retries ThrottlingException with jittered backoff and succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];

    const invoker = new LambdaInvoker(
      {
        send: async () => {
          calls += 1;
          if (calls <= 2) {
            const e = new Error("Throttled");
            e.name = "ThrottlingException";
            throw e;
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ ok: true }))),
          };
        },
      },
      arns,
      {
        maxAttempts: 3,
        baseDelayMs: 100,
        maxDelayMs: 1000,
        sleep: async (ms) => {
          delays.push(ms);
        },
        random: () => 0.5,
      },
    );

    const res = await invoker.call<{ ok: boolean }>("domain", "cost.compute", {}, ctx);
    assert.equal(calls, 3);
    assert.deepEqual(delays, [50, 100]);
    assert.deepEqual(res, { ok: true, data: { ok: true } });
  });

  it("invoker times out a hung invoke and returns Upstream error", async () => {
    let calls = 0;
    let abortedCount = 0;
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (() => true) as typeof process.stderr.write;

    try {
      const invoker = new LambdaInvoker(
        {
          send: async (_cmd, opts) => {
            calls += 1;
            return new Promise((_resolve, reject) => {
              opts?.abortSignal?.addEventListener("abort", () => {
                abortedCount += 1;
                reject(opts.abortSignal?.reason ?? new Error("aborted"));
              });
            });
          },
        },
        arns,
        {
          maxAttempts: 2,
          baseDelayMs: 1,
          maxDelayMs: 10,
          sleep: async () => {},
        },
      );

      const res = await invoker.call("infrastructure", "channelRepo.get", {}, ctx, 25);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.type, "Upstream");
      }
      assert.equal(calls, 2);
      assert.equal(abortedCount, 2);
    } finally {
      process.stderr.write = origWrite;
    }
  });
});
