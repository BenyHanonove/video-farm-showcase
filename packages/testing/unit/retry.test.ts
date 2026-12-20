// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Retry and timeout primitives under test
import {
  withRetry,
  withTimeout,
  isThrottleError,
  isTransientAwsError,
  TimeoutError,
} from "@vf/runtime";

describe("withRetry", () => {
  it("retries retryable errors up to maxAttempts then throws last error", async () => {
    let calls = 0;
    const errors = [
      Object.assign(new Error("err-1"), { name: "ThrottlingException" }),
      Object.assign(new Error("err-2"), { name: "ThrottlingException" }),
      Object.assign(new Error("err-3"), { name: "ThrottlingException" }),
    ];

    let caught: Error | undefined;
    try {
      await withRetry(
        async (attempt) => {
          calls += 1;
          assert.equal(attempt, calls);
          throw errors[calls - 1];
        },
        {
          maxAttempts: 3,
          baseDelayMs: 10,
          maxDelayMs: 100,
          attemptTimeoutMs: 1000,
          isRetryable: isTransientAwsError,
          sleep: async () => {},
        },
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.equal(caught, errors[2]);

    assert.equal(calls, 3);
  });

  it("does not retry non-retryable errors", async () => {
    let calls = 0;
    const validationErr = Object.assign(new Error("bad input"), {
      name: "ValidationException",
    });

    let caught: Error | undefined;
    try {
      await withRetry(
        async () => {
          calls += 1;
          throw validationErr;
        },
        {
          maxAttempts: 3,
          baseDelayMs: 10,
          maxDelayMs: 100,
          attemptTimeoutMs: 1000,
          isRetryable: isTransientAwsError,
          sleep: async () => {},
        },
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.equal(caught, validationErr);

    assert.equal(calls, 1);
  });

  it("delay uses full jitter and caps at maxDelayMs", async () => {
    const delays: number[] = [];
    let calls = 0;

    await assert.rejects(() =>
      withRetry(
        async () => {
          calls += 1;
          throw new TimeoutError("boom");
        },
        {
          maxAttempts: 4,
          baseDelayMs: 100,
          maxDelayMs: 250,
          attemptTimeoutMs: 1000,
          isRetryable: isTransientAwsError,
          sleep: async (ms) => {
            delays.push(ms);
          },
          random: () => 1,
        },
      ),
    );

    assert.equal(calls, 4);
    assert.deepEqual(delays, [100, 200, 250]);
  });

  it("returns result when a retry succeeds", async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls < 2) {
          throw Object.assign(new Error("throttle"), { name: "TooManyRequestsException" });
        }
        return "ok";
      },
      {
        maxAttempts: 3,
        baseDelayMs: 5,
        maxDelayMs: 50,
        attemptTimeoutMs: 1000,
        isRetryable: isTransientAwsError,
        sleep: async () => {},
      },
    );

    assert.equal(result, "ok");
    assert.equal(calls, 2);
  });

  it("enforces attemptTimeoutMs per attempt and provides a fresh AbortSignal", async () => {
    const signals: AbortSignal[] = [];
    const result = await withRetry(
      async (attempt, signal) => {
        signals.push(signal);
        if (attempt === 1) {
          return new Promise<string>(() => {
            // Never resolves -> triggers attemptTimeoutMs
          });
        }
        assert.equal(signal.aborted, false);
        return "recovered";
      },
      {
        maxAttempts: 2,
        baseDelayMs: 1,
        maxDelayMs: 10,
        attemptTimeoutMs: 15,
        isRetryable: isTransientAwsError,
        sleep: async () => {},
      },
    );

    assert.equal(result, "recovered");
    assert.equal(signals.length, 2);
    assert.equal(signals[0]?.aborted, true);
    assert.equal(signals[1]?.aborted, false);
  });
});

describe("withTimeout", () => {
  it("withTimeout rejects with TimeoutError and aborts the signal", async () => {
    let capturedSignal: AbortSignal | undefined;
    let abortedObserved = false;

    let caught: Error | undefined;
    try {
      await withTimeout(
        (signal) => {
          capturedSignal = signal;
          signal.addEventListener("abort", () => {
            abortedObserved = true;
          });
          return new Promise<string>(() => {
            // Never settles
          });
        },
        20,
      );
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof Error);
    assert.equal(caught.name, "TimeoutError");
    assert.ok(caught instanceof TimeoutError);

    assert.ok(capturedSignal !== undefined);
    assert.equal(capturedSignal.aborted, true);
    assert.equal(abortedObserved, true);
  });

  it("resolves with fn result before timeout", async () => {
    const value = await withTimeout(async (signal) => {
      assert.equal(signal.aborted, false);
      return 42;
    }, 100);
    assert.equal(value, 42);
  });
});

describe("isTransientAwsError", () => {
  it("classifies ThrottlingException true, ValidationException false", () => {
    const throttling = Object.assign(new Error("slow down"), { name: "ThrottlingException" });
    const validation = Object.assign(new Error("invalid"), { name: "ValidationException" });

    assert.equal(isTransientAwsError(throttling), true);
    assert.equal(isTransientAwsError(validation), false);
  });

  it("classifies all transient names and HTTP 429/5xx status codes", () => {
    const transientNames = [
      "ThrottlingException",
      "TooManyRequestsException",
      "ProvisionedThroughputExceededException",
      "ServiceException",
      "Lambda.ServiceException",
      "RequestTimeout",
      "TimeoutError",
    ];
    for (const name of transientNames) {
      assert.equal(isTransientAwsError(Object.assign(new Error(name), { name })), true, name);
    }

    assert.equal(isTransientAwsError(Object.assign(new Error("429"), { $metadata: { httpStatusCode: 429 } })), true);
    assert.equal(isTransientAwsError(Object.assign(new Error("500"), { $metadata: { httpStatusCode: 500 } })), true);
    assert.equal(isTransientAwsError(Object.assign(new Error("503"), { $metadata: { httpStatusCode: 503 } })), true);
    assert.equal(isTransientAwsError(Object.assign(new Error("400"), { $metadata: { httpStatusCode: 400 } })), false);
    assert.equal(isTransientAwsError(Object.assign(new Error("404"), { $metadata: { httpStatusCode: 404 } })), false);
  });
});

describe("isThrottleError", () => {
  it("classifies throttle names and HTTP 429 true, and timeouts/5xx/4xx false", () => {
    const throttleErrors = [
      Object.assign(new Error("t1"), { name: "ThrottlingException" }),
      Object.assign(new Error("t2"), { name: "TooManyRequestsException" }),
      Object.assign(new Error("t3"), { name: "ProvisionedThroughputExceededException" }),
      Object.assign(new Error("t4"), { $metadata: { httpStatusCode: 429 } }),
    ];
    for (const e of throttleErrors) {
      assert.equal(isThrottleError(e), true, e.message);
    }

    const nonThrottleErrors = [
      new TimeoutError("timed out"),
      Object.assign(new Error("svc"), { name: "ServiceException" }),
      Object.assign(new Error("500"), { $metadata: { httpStatusCode: 500 } }),
      Object.assign(new Error("503"), { $metadata: { httpStatusCode: 503 } }),
      Object.assign(new Error("val"), { name: "ValidationException" }),
      null,
      undefined,
      "string error",
    ];
    for (const e of nonThrottleErrors) {
      assert.equal(isThrottleError(e), false, String(e));
    }
  });
});
