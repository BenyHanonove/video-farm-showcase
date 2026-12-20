// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared package exports under test
import {
  ConfigError,
  ok,
  err,
  ERROR_HTTP_STATUS,
  newId,
  isValidUlid,
  logger,
  requireStage,
} from "@vf/shared";
import { parseJsonValue, parseModelJson, toError, type JsonValue } from "@vf/shared/json/index";

describe("packages/shared", () => {
  it("builds ok and err LayerResponse shapes", () => {
    const success = ok({ count: 3 });
    assert.deepEqual(success, { ok: true, data: { count: 3 } });

    const failure = err("NotFound", "Channel not found", { id: "123" });
    assert.deepEqual(failure, {
      ok: false,
      error: { type: "NotFound", message: "Channel not found", details: { id: "123" } },
    });
  });

  it("maps DomainErrorType to expected HTTP status codes", () => {
    assert.equal(ERROR_HTTP_STATUS.Validation, 400);
    assert.equal(ERROR_HTTP_STATUS.Forbidden, 403);
    assert.equal(ERROR_HTTP_STATUS.NotFound, 404);
    assert.equal(ERROR_HTTP_STATUS.AlreadyExists, 409);
    assert.equal(ERROR_HTTP_STATUS.Conflict, 409);
    assert.equal(ERROR_HTTP_STATUS.Policy, 422);
    assert.equal(ERROR_HTTP_STATUS.Upstream, 502);
  });

  it("generates and validates ULIDs", () => {
    const id1 = newId();
    const id2 = newId();
    assert.equal(isValidUlid(id1), true);
    assert.equal(isValidUlid(id2), true);
    assert.notEqual(id1, id2);
    assert.equal(isValidUlid("not-a-ulid"), false);
  });

  it("logs structured JSON without throwing on Error objects", () => {
    const lines: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      lines.push(chunk.toString());
      return true;
    }) as typeof process.stderr.write;

    try {
      logger.error(new Error("boom"), { requestId: "req-1" });
    } finally {
      process.stderr.write = originalWrite;
    }

    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]!) as Record<string, JsonValue>;
    assert.equal(parsed.level, "error");
    assert.equal(parsed.message, "boom");
    assert.equal(parsed.requestId, "req-1");
  });

  it("parseJsonValue parses valid JSON into JsonValue", () => {
    const value: JsonValue = parseJsonValue('{"a":1,"b":[true,null,"x"]}');
    assert.deepEqual(value, { a: 1, b: [true, null, "x"] });
  });

  it("parseJsonValue throws SyntaxError on invalid JSON", () => {
    assert.throws(() => parseJsonValue("invalid"), SyntaxError);
  });

  it("toError returns the same Error instance and wraps non-Errors", () => {
    const original = new Error("boom");
    assert.equal(toError(original), original);

    const wrapped = toError("boom");
    assert.ok(wrapped instanceof Error);
    assert.equal(wrapped.message, "boom");
  });

  it("requireStage accepts dev and live and throws ConfigError otherwise", () => {
    assert.equal(requireStage("live"), "live");
    assert.equal(requireStage("dev"), "dev");

    for (const bad of [undefined, "", "prod", "LIVE", "super-secret-stage-value-12345"]) {
      let caught: Error | undefined;
      try {
        requireStage(bad);
      } catch (e: unknown) {
        if (e instanceof Error) caught = e;
      }
      assert.ok(caught instanceof ConfigError, `expected ConfigError for ${String(bad)}`);
      assert.deepEqual(caught.keys, ["STAGE"]);
      if (bad && bad.length > 16) {
        assert.equal(caught.message.includes(bad), false, "message must not echo long values");
      }
    }
  });

  it("parseModelJson strips markdown fences, extracts embedded JSON, and throws SyntaxError on invalid input", () => {
    assert.deepEqual(parseModelJson('```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(parseModelJson('Here you go: {"a":1} thanks'), { a: 1 });
    assert.deepEqual(parseModelJson("[1,2]"), [1, 2]);
    assert.throws(() => parseModelJson("not json"), SyntaxError);
    assert.throws(() => parseModelJson(""), SyntaxError);
  });
});
