// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External schema library
import { z } from "zod";

// Shared service map and response helpers
import { EnvKey, err, ok, SERVICE_CALLS, type JsonValue, type RequestContext } from "@vf/shared";

// Subject under test
import { callService, serviceFunctionName, type LambdaSendClient } from "@vf/runtime";

const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };
const schema = z.object({ name: z.string() }).strict();
const target = { owner: "styles", fn: "internal", stage: "dev" } as const;

interface Sent {
  FunctionName?: string;
  Payload?: Uint8Array;
}

// Fake Lambda client that records each command and answers with a fixed reply
function fakeClient(reply: JsonValue | object, functionError?: string): { client: LambdaSendClient; sent: Sent[] } {
  const sent: Sent[] = [];
  const client = {
    send: async (command: { input: Sent }) => {
      sent.push(command.input);
      return {
        ...(functionError ? { FunctionError: functionError } : {}),
        Payload: new TextEncoder().encode(JSON.stringify(reply)),
      };
    },
  } as object as LambdaSendClient;
  return { client, sent };
}

// Fake client that always fails with the given error name
function failingClient(name: string): { client: LambdaSendClient; calls: () => number } {
  let count = 0;
  const client = {
    send: async () => {
      count += 1;
      throw Object.assign(new Error("boom"), { name });
    },
  } as object as LambdaSendClient;
  return { client, calls: () => count };
}

describe("serviceFunctionName", () => {
  it("prefixes live and dev names", () => {
    assert.equal(serviceFunctionName("live", "ai", "internal"), "vf-ai-internal");
    assert.equal(serviceFunctionName("dev", "ai", "internal"), "vf-dev-ai-internal");
  });
});

describe("callService", () => {
  it("sends op, payload and ctx to the owner's function and returns the parsed data", async () => {
    const { client, sent } = fakeClient(ok({ name: "ink" }));
    const res = await callService(client, target, "style.get", { id: "s1" }, ctx, schema);
    assert.deepEqual(res, ok({ name: "ink" }));
    assert.equal(sent[0]?.FunctionName, "vf-dev-styles-internal");
    assert.deepEqual(JSON.parse(new TextDecoder().decode(sent[0]?.Payload)), { op: "style.get", payload: { id: "s1" }, ctx });
  });

  it("returns Upstream when the reply fails the schema, without echoing values", async () => {
    const { client } = fakeClient(ok({ name: "ink", secret: "sk-hidden" }));
    const res = await callService(client, target, "style.get", {}, ctx, schema);
    assert.equal(res.ok, false);
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.doesNotMatch(JSON.stringify(res), /sk-hidden/);
  });

  it("returns Upstream when the reply is not a layer response", async () => {
    for (const reply of [null as JsonValue, "text", { ok: false }]) {
      const res = await callService(fakeClient(reply as JsonValue).client, target, "style.get", {}, ctx, schema);
      assert.equal(!res.ok && res.error.type, "Upstream");
    }
  });

  it("passes the owner's error through unchanged", async () => {
    const failure = err("NotFound", "Art style not found", { id: "s1" });
    const res = await callService(fakeClient(failure).client, target, "style.get", {}, ctx, schema);
    assert.deepEqual(res, failure);
  });

  it("maps a FunctionError to Upstream with no payload text", async () => {
    const { client } = fakeClient({ errorType: "Error", errorMessage: "sk-hidden" }, "Unhandled");
    const res = await callService(client, target, "style.get", {}, ctx, schema);
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.doesNotMatch(JSON.stringify(res), /sk-hidden/);
  });

  it("retries a transient failure for listed ops but not for render.request", async () => {
    const read = failingClient("TimeoutError");
    await callService(read.client, target, "style.get", {}, ctx, schema);
    assert.ok(read.calls() > 1);

    const paid = failingClient("TimeoutError");
    await callService(paid.client, { owner: "render", fn: "request", stage: "dev" }, "render.request", {}, ctx, schema);
    assert.equal(paid.calls(), 1);
  });
});

// Client that answers with raw bytes, optionally as a crashed function
function rawClient(body: string, functionError?: string): LambdaSendClient {
  return {
    send: async () => ({
      ...(functionError ? { FunctionError: functionError } : {}),
      Payload: new TextEncoder().encode(body),
    }),
  };
}

// Run a call with LOG_STACKS=1 (the most verbose logging) and return everything written to stderr
async function captureLogs(run: () => Promise<object>): Promise<string> {
  const write = process.stderr.write;
  const logStacks = process.env[EnvKey.LogStacks];
  let logs = "";
  process.stderr.write = ((chunk: string) => {
    logs += chunk;
    return true;
  }) as typeof process.stderr.write;
  process.env[EnvKey.LogStacks] = "1";
  try {
    await run();
  } finally {
    process.stderr.write = write;
    if (logStacks === undefined) delete process.env[EnvKey.LogStacks];
    else process.env[EnvKey.LogStacks] = logStacks;
  }
  return logs;
}

describe("callService logging", () => {
  it("never logs the callee's error text on a FunctionError, only its type and function name", async () => {
    const body = JSON.stringify({ errorType: "SyntaxError", errorMessage: "sk-hidden", trace: ["sk-trace"] });
    const logs = await captureLogs(() => callService(rawClient(body, "Unhandled"), target, "style.get", {}, ctx, schema));
    assert.doesNotMatch(logs, /sk-hidden|sk-trace/);
    assert.match(logs, /SyntaxError/);
    assert.match(logs, /vf-dev-styles-internal/);
  });

  it("never logs a parser snippet of a reply that is not JSON", async () => {
    const logs = await captureLogs(() => callService(rawClient("sk-hidden"), target, "style.get", {}, ctx, schema));
    assert.doesNotMatch(logs, /sk-hid/);
    assert.match(logs, /vf-dev-styles-internal/);
  });
});

describe("callService wait", () => {
  it("gives up on each attempt after the target's own wait", async () => {
    let attempts = 0;
    const client = {
      send: (_cmd: object, options: { abortSignal: AbortSignal }) => {
        attempts += 1;
        return new Promise((_resolve, reject) => options.abortSignal.addEventListener("abort", () => reject(new Error("aborted"))));
      },
    } as object as LambdaSendClient;
    const res = await callService(client, { ...target, attemptTimeoutMs: 5 }, "style.get", {}, ctx, schema);
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.ok(attempts >= 1);
  });
});

describe("callService reply envelope", () => {
  it("rejects a reply without ok true even when its data fits the schema", async () => {
    for (const reply of [{ data: { name: "ink" } }, { ok: "yes", data: { name: "ink" } }]) {
      const res = await callService(fakeClient(reply).client, target, "style.get", {}, ctx, schema);
      assert.equal(!res.ok && res.error.type, "Upstream");
    }
  });
});

describe("SERVICE_CALLS", () => {
  it("lists exactly the planned calls", () => {
    assert.deepEqual(
      SERVICE_CALLS.map((c) => `${c.owner}-${c.fn} ${c.ops.join(",")} <- ${c.callers.join(",")}`),
      [
        "account-openrouterkey secret.openRouterKey <- channels,pitches,videos",
        "account-drivetoken secret.driveAccessToken <- videos",
        "ai-internal ai.resolve <- channels,pitches,videos",
        "styles-internal style.get <- channels,pitches,videos",
        "channels-internal channel.get,channel.countByArtStyle <- ai,styles,pitches,videos,youtube",
        "pitches-internal pitch.get <- videos",
        "videos-render render.inputs,render.outputUrl <- render",
        "render-request render.request <- videos",
      ],
    );
  });

  it("never lists an owner as its own caller", () => {
    for (const call of SERVICE_CALLS) assert.ok(!call.callers.includes(call.owner), `${call.owner}-${call.fn}`);
  });
});
