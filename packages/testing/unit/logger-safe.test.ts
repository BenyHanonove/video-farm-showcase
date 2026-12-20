// Node built-in test runner and assertions
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";

// Logger and safeStringify under test
import { EnvKey, logger, safeStringify, type JsonObject, type LogMeta } from "@vf/shared";

describe("logger safeStringify", () => {
  const originalLogStacks = process.env[EnvKey.LogStacks];

  afterEach(() => {
    if (originalLogStacks === undefined) {
      delete process.env[EnvKey.LogStacks];
    } else {
      process.env[EnvKey.LogStacks] = originalLogStacks;
    }
  });

  it("safeStringify handles circular objects", () => {
    const obj: JsonObject = { name: "root" };
    obj.self = obj;

    const result = safeStringify(obj);
    const parsed = JSON.parse(result) as Record<string, JsonObject | string | number | boolean | null>;
    assert.equal(parsed.name, "root");
    assert.equal(parsed.self, "[Circular]");
  });

  it("safeStringify preserves shared non-circular references", () => {
    const shared = { id: 1 };
    const obj = { a: shared, b: shared };

    const parsed = JSON.parse(safeStringify(obj)) as {
      a: { id: number };
      b: { id: number };
    };
    assert.deepEqual(parsed.a, { id: 1 });
    assert.deepEqual(parsed.b, { id: 1 });
  });

  it("safeStringify handles BigInt values", () => {
    const parsed = JSON.parse(safeStringify({ count: 42n })) as { count: string };
    assert.equal(parsed.count, "42");
  });

  it("safeStringify serializes Error without stack by default", () => {
    delete process.env[EnvKey.LogStacks];
    const error = new TypeError("bad input");
    const parsed = JSON.parse(safeStringify(error)) as Record<string, JsonObject | string | number | boolean | null>;

    assert.equal(parsed.name, "TypeError");
    assert.equal(parsed.message, "bad input");
    assert.equal("stack" in parsed, false);
  });

  it("safeStringify includes Error stack when LOG_STACKS=1", () => {
    process.env[EnvKey.LogStacks] = "1";
    const error = new Error("with stack");
    const parsed = JSON.parse(safeStringify(error)) as Record<string, JsonObject | string | number | boolean | null>;

    assert.equal(parsed.name, "Error");
    assert.equal(parsed.message, "with stack");
    assert.equal(typeof parsed.stack, "string");
    assert.match(String(parsed.stack), /with stack/);
  });

  it("safeStringify never throws on objects with throwing getters", () => {
    const nasty = Object.defineProperty({}, "boom", {
      enumerable: true,
      get() {
        throw new Error("getter exploded");
      },
    });

    assert.doesNotThrow(() => {
      const out = safeStringify(nasty);
      assert.equal(typeof out, "string");
      assert.ok(out.length > 0);
    });
  });

  it("logger.error does not throw on circular context", () => {
    const lines: string[] = [];
    const originalWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      lines.push(chunk.toString());
      return true;
    }) as typeof process.stderr.write;

    const meta: LogMeta = { requestId: "req-circ" };
    meta.self = meta;

    try {
      assert.doesNotThrow(() => {
        logger.error(new Error("boom"), meta);
      });
    } finally {
      process.stderr.write = originalWrite;
    }

    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]!) as Record<string, JsonObject | string | number | boolean | null>;
    assert.equal(parsed.level, "error");
    assert.equal(parsed.message, "boom");
    assert.equal(parsed.errorName, "Error");
    assert.equal(parsed.requestId, "req-circ");
    assert.deepEqual(parsed.self, { requestId: "req-circ", self: "[Circular]" });
    assert.equal("stack" in parsed, false);
  });

  it("logger.info does not throw on circular context or BigInt", () => {
    const lines: string[] = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array): boolean => {
      lines.push(chunk.toString());
      return true;
    }) as typeof process.stdout.write;

    const meta: LogMeta = { bytes: 123n };
    meta.self = meta;

    try {
      assert.doesNotThrow(() => {
        logger.info("hello", meta);
      });
    } finally {
      process.stdout.write = originalWrite;
    }

    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]!) as Record<string, JsonObject | string | number | boolean | null>;
    assert.equal(parsed.level, "info");
    assert.equal(parsed.message, "hello");
    assert.equal(parsed.bytes, "123");
    assert.deepEqual(parsed.self, { bytes: "123", self: "[Circular]" });
  });

  it("meta cannot override level, timestamp or message", () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const origStdout = process.stdout.write.bind(process.stdout);
    const origStderr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string | Uint8Array): boolean => {
      stdoutLines.push(chunk.toString());
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array): boolean => {
      stderrLines.push(chunk.toString());
      return true;
    }) as typeof process.stderr.write;

    try {
      logger.info("real", { level: "error", message: "fake", timestamp: "x" });
      logger.error(new Error("boom"), { level: "info", message: "fake", timestamp: "x" });
    } finally {
      process.stdout.write = origStdout;
      process.stderr.write = origStderr;
    }

    const infoLine = JSON.parse(stdoutLines[0]!) as Record<string, string>;
    assert.equal(infoLine.level, "info");
    assert.equal(infoLine.message, "real");
    assert.notEqual(infoLine.timestamp, "x");

    const errorLine = JSON.parse(stderrLines[0]!) as Record<string, string>;
    assert.equal(errorLine.level, "error");
    assert.equal(errorLine.message, "boom");
    assert.notEqual(errorLine.timestamp, "x");
  });
});
