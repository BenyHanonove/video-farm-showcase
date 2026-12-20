// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Runtime invoker and shared contract types
import { isIdempotentOp, LambdaInvoker, TimeoutError } from "@vf/runtime";
import { EnvKey, ok, type RequestContext } from "@vf/shared";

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
  it("non-idempotent op is not retried after TimeoutError", async () => {
    assert.equal(isIdempotentOp("ai.generateBible"), false);
    let calls = 0;
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (() => true) as typeof process.stderr.write;

    try {
      const invoker = new LambdaInvoker(
        {
          send: async () => {
            calls += 1;
            throw new TimeoutError("timed out");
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

      const res = await invoker.call("infrastructure", "ai.generateBible", { channelId: "c1" }, ctx);
      assert.equal(calls, 1);
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.error.type, "Upstream");
      }
    } finally {
      process.stderr.write = origWrite;
    }
  });

  it("non-idempotent op is not retried after 5xx error", async () => {
    let calls = 0;
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (() => true) as typeof process.stderr.write;

    try {
      const invoker = new LambdaInvoker(
        {
          send: async () => {
            calls += 1;
            throw Object.assign(new Error("Service unavailable"), {
              name: "ServiceException",
              $metadata: { httpStatusCode: 503 },
            });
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

  it("non-idempotent op is retried after throttling", async () => {
    let calls = 0;
    const invoker = new LambdaInvoker(
      {
        send: async () => {
          calls += 1;
          if (calls === 1) {
            throw Object.assign(new Error("Too many requests"), { name: "TooManyRequestsException" });
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ saved: true }))),
          };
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

    const res = await invoker.call<{ saved: boolean }>("infrastructure", "channelRepo.put", { id: "c1" }, ctx);
    assert.equal(calls, 2);
    assert.deepEqual(res, { ok: true, data: { saved: true } });
  });

  it("idempotent get is retried after TimeoutError", async () => {
    assert.equal(isIdempotentOp("channelRead.get"), true);
    let calls = 0;
    const invoker = new LambdaInvoker(
      {
        send: async () => {
          calls += 1;
          if (calls === 1) {
            throw new TimeoutError("timed out");
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ id: "c1" }))),
          };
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

    const res = await invoker.call<{ id: string }>("infrastructure", "channelRead.get", { id: "c1" }, ctx);
    assert.equal(calls, 2);
    assert.deepEqual(res, { ok: true, data: { id: "c1" } });
  });

  it("domain target is always idempotent", async () => {
    let calls = 0;
    const invoker = new LambdaInvoker(
      {
        send: async () => {
          calls += 1;
          if (calls === 1) {
            throw new TimeoutError("timed out");
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ pure: true }))),
          };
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

    const res = await invoker.call<{ pure: boolean }>("domain", "anything.op", {}, ctx);
    assert.equal(calls, 2);
    assert.deepEqual(res, { ok: true, data: { pure: true } });
  });

  it("extra idempotent ops are honored", async () => {
    assert.equal(isIdempotentOp("custom.op"), false);
    assert.equal(isIdempotentOp("custom.op", new Set(["custom.op"])), true);

    let calls = 0;
    const invoker = new LambdaInvoker(
      {
        send: async () => {
          calls += 1;
          if (calls === 1) {
            throw new TimeoutError("timed out");
          }
          return {
            Payload: new TextEncoder().encode(JSON.stringify(ok({ custom: true }))),
          };
        },
      },
      arns,
      {
        maxAttempts: 3,
        baseDelayMs: 1,
        maxDelayMs: 10,
        idempotentOps: new Set(["custom.op"]),
        sleep: async () => {},
      },
    );

    const res = await invoker.call<{ custom: boolean }>("infrastructure", "custom.op", {}, ctx);
    assert.equal(calls, 2);
    assert.deepEqual(res, { ok: true, data: { custom: true } });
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

  it("FunctionError body is logged without trace unless LOG_STACKS=1", async () => {
    const payload = new TextEncoder().encode(
      JSON.stringify({ errorType: "Error", errorMessage: "x", trace: ["at secret"] }),
    );
    const invoker = new LambdaInvoker(
      {
        send: async () => ({
          FunctionError: "Unhandled",
          Payload: payload,
        }),
      },
      arns,
    );

    const origLogStacks = process.env[EnvKey.LogStacks];
    const origWrite = process.stderr.write.bind(process.stderr);
    let stderrUnset = "";
    let stderrEnabled = "";

    try {
      delete process.env[EnvKey.LogStacks];
      process.stderr.write = ((chunk: string | Uint8Array): boolean => {
        stderrUnset += chunk.toString();
        return true;
      }) as typeof process.stderr.write;
      const res1 = await invoker.call("infrastructure", "channelRepo.get", {}, ctx);
      assert.equal(res1.ok, false);

      process.env[EnvKey.LogStacks] = "1";
      process.stderr.write = ((chunk: string | Uint8Array): boolean => {
        stderrEnabled += chunk.toString();
        return true;
      }) as typeof process.stderr.write;
      const res2 = await invoker.call("infrastructure", "channelRepo.get", {}, ctx);
      assert.equal(res2.ok, false);
    } finally {
      process.stderr.write = origWrite;
      if (origLogStacks === undefined) {
        delete process.env[EnvKey.LogStacks];
      } else {
        process.env[EnvKey.LogStacks] = origLogStacks;
      }
    }

    assert.match(stderrUnset, /errorType/);
    assert.doesNotMatch(stderrUnset, /at secret/);
    assert.match(stderrEnabled, /errorType/);
    assert.match(stderrEnabled, /at secret/);
  });
});
