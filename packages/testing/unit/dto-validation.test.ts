// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External schema validation library
import { z } from "zod";

// Subject under test
import {
  UlidSchema,
  TimestampSchema,
  StageSchema,
  LastEditorSchema,
  parseInputDto,
  validateOutputDto,
} from "@vf/shared/contracts/index";

describe("shared DTO schemas", () => {
  it("UlidSchema accepts valid ULIDs and rejects invalid values", () => {
    assert.equal(UlidSchema.safeParse("01ARZ3NDEKTSV4RRFFQ69G5FAV").success, true);
    assert.equal(UlidSchema.safeParse("name#foo").success, false);
    assert.equal(UlidSchema.safeParse("").success, false);
  });

  it("TimestampSchema accepts positive finite integers and rejects invalid values", () => {
    assert.equal(TimestampSchema.safeParse(1_700_000_000_000).success, true);
    assert.equal(TimestampSchema.safeParse(0).success, false);
    assert.equal(TimestampSchema.safeParse(-1).success, false);
    assert.equal(TimestampSchema.safeParse(1.5).success, false);
    assert.equal(TimestampSchema.safeParse(Number.POSITIVE_INFINITY).success, false);
  });

  it("StageSchema accepts dev and live only", () => {
    assert.equal(StageSchema.safeParse("dev").success, true);
    assert.equal(StageSchema.safeParse("live").success, true);
    assert.equal(StageSchema.safeParse("prod").success, false);
  });

  it("LastEditorSchema accepts allowed editor sources only", () => {
    for (const editor of ["api", "worker", "workflow", "reconciler", "dlq"]) {
      assert.equal(LastEditorSchema.safeParse(editor).success, true);
    }
    assert.equal(LastEditorSchema.safeParse("unknown").success, false);
  });
});

describe("parseInputDto", () => {
  const strictSchema = z
    .object({
      channelId: UlidSchema,
      name: z.string().min(1),
    })
    .strict();

  it("returns ok(parsed) for valid input", () => {
    const res = parseInputDto(
      strictSchema,
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "Main" },
      "CreateChannelInput",
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, {
        channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        name: "Main",
      });
    }
  });

  it("returns Validation error naming the failing field when missing", () => {
    const res = parseInputDto(
      strictSchema,
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
      "CreateChannelInput",
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.match(res.error.message, /CreateChannelInput/);
      assert.match(res.error.message, /name/);
    }
  });

  it("returns Validation error naming the failing field on wrong type", () => {
    const res = parseInputDto(
      strictSchema,
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: 123 },
      "CreateChannelInput",
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.match(res.error.message, /name/);
    }
  });

  it("returns Validation error on extra unknown keys", () => {
    const res = parseInputDto(
      strictSchema,
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "Main", extra: true },
      "CreateChannelInput",
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.match(res.error.message, /CreateChannelInput/);
      assert.match(res.error.message, /extra/);
    }
  });
});

describe("validateOutputDto", () => {
  const outputSchema = z
    .object({
      channelId: UlidSchema,
      name: z.string().min(1),
    })
    .strict();

  it("returns ok(parsed) for clean output", () => {
    const res = validateOutputDto(
      outputSchema,
      { channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "Main" },
      "ChannelDto",
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.data, {
        channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        name: "Main",
      });
    }
  });

  it("rejects extra owner field with Upstream error", () => {
    const leaked = {
      channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      name: "Main",
      owner: "user-123",
    };
    const res = validateOutputDto(outputSchema, leaked, "ChannelDto");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.match(res.error.message, /ChannelDto/);
      assert.match(res.error.message, /owner/);
    }
  });

  it("rejects extra lastEditor field with Upstream error", () => {
    const leaked = {
      channelId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      name: "Main",
      lastEditor: "api",
    };
    const res = validateOutputDto(outputSchema, leaked, "ChannelDto");
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Upstream");
      assert.match(res.error.message, /ChannelDto/);
      assert.match(res.error.message, /lastEditor/);
    }
  });
});
