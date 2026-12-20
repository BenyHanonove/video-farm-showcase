// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared request-input validation helpers under test
import {
  boundedString,
  mergePathParams,
  parseJsonBody,
  parseLimit,
  pathId,
  requireTimestamp,
} from "@vf/runtime";

describe("httpInput validation helpers", () => {
  it("parseJsonBody accepts empty/undefined and valid objects, rejects arrays, primitives, null, invalid JSON, and oversize bodies", () => {
    const empty1 = parseJsonBody(undefined);
    assert.equal(empty1.ok, true);
    if (empty1.ok) assert.deepEqual(empty1.value, {});

    const empty2 = parseJsonBody("");
    assert.equal(empty2.ok, true);
    if (empty2.ok) assert.deepEqual(empty2.value, {});

    const valid = parseJsonBody('{"name":"Space","count":3}');
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.deepEqual(valid.value, { name: "Space", count: 3 });
      assert.deepEqual(valid.data, { name: "Space", count: 3 });
    }

    const oversize = JSON.stringify({ pad: "a".repeat(70_000) });
    for (const bad of ["[]", "null", '"x"', "42", "true", "{", oversize]) {
      const res = parseJsonBody(bad);
      assert.equal(res.ok, false, `expected parseJsonBody to reject: ${bad.slice(0, 20)}`);
      if (!res.ok) {
        assert.ok(res.message.length > 0);
      }
    }

    const customLimit = parseJsonBody('{"a":"1234567890"}', { maxBytes: 8 });
    assert.equal(customLimit.ok, false);
  });

  it("mergePathParams ensures path params always overwrite body keys", () => {
    const merged = mergePathParams(
      { id: "evil", x: 1 },
      { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
    );
    assert.deepEqual(merged, { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", x: 1 });
  });

  it("parseLimit validates bounded positive integers and applies default when undefined", () => {
    const def = parseLimit(undefined, { default: 50, max: 100 });
    assert.deepEqual(def, { ok: true, value: 50 });

    const valid = parseLimit("25", { default: 50, max: 100 });
    assert.deepEqual(valid, { ok: true, value: 25 });

    for (const bad of ["0", "-1", "1e9", "abc", "1.5", "", "500"]) {
      const res = parseLimit(bad, { default: 50, max: 100 });
      assert.equal(res.ok, false, `expected parseLimit to reject "${bad}"`);
    }
  });

  it("requireTimestamp accepts positive safe integers and rejects invalid values", () => {
    assert.deepEqual(requireTimestamp(1700000000), { ok: true, value: 1700000000 });

    for (const bad of [0, -10, Number.NaN, Number.POSITIVE_INFINITY, "5", 1.5, null, undefined]) {
      const res = requireTimestamp(bad);
      assert.equal(res.ok, false, `expected requireTimestamp to reject ${String(bad)}`);
    }
  });

  it("boundedString trims strings, enforces min/max, and names the field on failure", () => {
    const okRes = boundedString("  hi  ", "title", { min: 1, max: 10 });
    assert.deepEqual(okRes, { ok: true, value: "hi" });

    const nonStr = boundedString(5, "title", { min: 1, max: 10 });
    assert.equal(nonStr.ok, false);
    if (!nonStr.ok) assert.match(nonStr.message, /title/);

    const tooShort = boundedString("   ", "title", { min: 1, max: 10 });
    assert.equal(tooShort.ok, false);
    if (!tooShort.ok) assert.match(tooShort.message, /title/);

    const tooLong = boundedString("a".repeat(11), "title", { min: 1, max: 10 });
    assert.equal(tooLong.ok, false);
    if (!tooLong.ok) assert.match(tooLong.message, /title/);
  });

  it("pathId decodes URI components and validates ULID format", () => {
    assert.equal(pathId("01ARZ3NDEKTSV4RRFFQ69G5FAV"), "01ARZ3NDEKTSV4RRFFQ69G5FAV");
    assert.equal(pathId("name%23foo"), null);
    assert.equal(pathId("%E0%A4%A"), null);
    assert.equal(pathId(undefined), null);
    assert.equal(pathId(""), null);
  });
});
