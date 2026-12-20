// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Job envelope parser under test
import { parseJobEnvelope } from "@vf/runtime";

const ALLOWED_OPS = new Set(["channels.job.generateBible", "channels.job.reviseBible"]);

const BASE_RULES = {
  service: "channels" as const,
  allowedOps: ALLOWED_OPS,
  stage: "dev" as const,
};

describe("parseJobEnvelope", () => {
  it("returns job with sanitized ctx for a valid EventBridge job envelope", () => {
    const res = parseJobEnvelope(
      {
        source: "vf.channels",
        "detail-type": "channels.job.requested",
        detail: {
          op: "channels.job.generateBible",
          payload: { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
          ctx: {
            requestId: "req-1",
            ownerId: "owner-1",
            stage: "dev",
            isAdmin: true,
            extra: "drop-me",
          },
        },
      },
      BASE_RULES,
    );

    assert.equal(res.kind, "job");
    if (res.kind === "job") {
      assert.equal(res.job.op, "channels.job.generateBible");
      assert.deepEqual(res.job.payload, { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" });
      assert.deepEqual(res.job.ctx, {
        requestId: "req-1",
        ownerId: "owner-1",
        stage: "dev",
      });
      assert.equal("isAdmin" in res.job.ctx, false);
      assert.equal("extra" in res.job.ctx, false);
    }
  });

  it("returns not-a-job for HTTP API events, primitives, and other detail-types", () => {
    assert.deepEqual(
      parseJobEnvelope(
        {
          version: "2.0",
          requestContext: { http: { method: "GET", path: "/channels" } },
        },
        BASE_RULES,
      ),
      { kind: "not-a-job" },
    );

    assert.deepEqual(
      parseJobEnvelope(
        {
          source: "vf.pitches",
          "detail-type": "pitches.job.requested",
          detail: {},
        },
        BASE_RULES,
      ),
      { kind: "not-a-job" },
    );

    assert.deepEqual(parseJobEnvelope(null, BASE_RULES), { kind: "not-a-job" });
    assert.deepEqual(parseJobEnvelope(undefined, BASE_RULES), { kind: "not-a-job" });
    assert.deepEqual(parseJobEnvelope([], BASE_RULES), { kind: "not-a-job" });
  });

  it("rejects malformed, cross-source, disallowed-op, missing-ctx, and cross-stage job envelopes", () => {
    const cases: Array<{ name: string; event: object }> = [
      {
        name: "wrong source",
        event: {
          source: "vf.pitches",
          "detail-type": "channels.job.requested",
          detail: {
            op: "channels.job.generateBible",
            payload: {},
            ctx: { requestId: "r1", ownerId: "u1", stage: "dev" },
          },
        },
      },
      {
        name: "disallowed command op",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
          detail: {
            op: "channels.command.approveBible",
            payload: {},
            ctx: { requestId: "r1", ownerId: "u1", stage: "dev" },
          },
        },
      },
      {
        name: "prototype op __proto__",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
          detail: {
            op: "__proto__",
            payload: {},
            ctx: { requestId: "r1", ownerId: "u1", stage: "dev" },
          },
        },
      },
      {
        name: "missing ownerId",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
          detail: {
            op: "channels.job.generateBible",
            payload: {},
            ctx: { requestId: "r1", stage: "dev" },
          },
        },
      },
      {
        name: "empty requestId",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
          detail: {
            op: "channels.job.generateBible",
            payload: {},
            ctx: { requestId: "   ", ownerId: "u1", stage: "dev" },
          },
        },
      },
      {
        name: "mismatched stage live vs dev",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
          detail: {
            op: "channels.job.generateBible",
            payload: {},
            ctx: { requestId: "r1", ownerId: "u1", stage: "live" },
          },
        },
      },
      {
        name: "missing detail",
        event: {
          source: "vf.channels",
          "detail-type": "channels.job.requested",
        },
      },
    ];

    for (const tc of cases) {
      const res = parseJobEnvelope(tc.event, BASE_RULES);
      assert.equal(res.kind, "rejected", `expected rejected for case: ${tc.name}`);
      if (res.kind === "rejected") {
        assert.ok(res.reason.length > 0, `expected non-empty reason for case: ${tc.name}`);
      }
    }
  });
});
