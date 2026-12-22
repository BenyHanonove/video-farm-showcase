// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// DLQ handler under test
import { handleDlqMessage } from "@vf/production/infrastructure/dlq/dlq.handler";

const MSG = {
  receiptHandle: "rh-1",
  jobId: "01ARZ3NDEKTSV4RRFFQ69G5FB0",
  manifestKey: "work/c/v/manifest.json",
  taskToken: "tok-1",
};

describe("DLQ handler safety (H6 T3)", () => {
  it("ignores missing/already-done jobs when markFailed throws ConditionalCheckFailedException", async () => {
    let failedSent = false;
    await assert.doesNotReject(() =>
      handleDlqMessage(MSG, {
        markFailed: async () => {
          const e = new Error("condition failed");
          e.name = "ConditionalCheckFailedException";
          throw e;
        },
        sendTaskFailure: async () => {
          failedSent = true;
        },
      }),
    );
    assert.equal(failedSent, true);
  });

  it("rethrows non-terminal sendTaskFailure errors so Lambda retries", async () => {
    await assert.rejects(
      () =>
        handleDlqMessage(MSG, {
          markFailed: async () => {},
          sendTaskFailure: async () => {
            const e = new Error("service down");
            e.name = "ServiceUnavailable";
            throw e;
          },
        }),
      /service down/,
    );
  });

  it("swallows terminal task token errors", async () => {
    await assert.doesNotReject(() =>
      handleDlqMessage(MSG, {
        markFailed: async () => {},
        sendTaskFailure: async () => {
          const e = new Error("timed out");
          e.name = "TaskTimedOut";
          throw e;
        },
      }),
    );
  });
});
