// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Shared layer contracts
import { EnvKey, ok, type Invoker, type JsonValue } from "@vf/shared";

// Model rules and schemas under test
import { isValidModelStep, validateSetModel } from "@vf/ai/domain/model/model.rules";
import { ModelSettingDtoSchema } from "@vf/ai/domain/model/model.schema";

// Load API composition root with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const { createAiApiHandler } = await import("@vf/ai/api/index").finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const VALID_ULID = "01J00000000000000000000001";

const validModelSettingDto = {
  step: "bible" as const,
  provider: "mock" as const,
  model: "mock",
  params: {},
  source: "channel" as const,
  timestamp: 1000,
};

// Build a mock API Gateway HTTP API v2 event
function makeEvent(
  method: string,
  path: string,
  opts: { body?: JsonValue; claims?: Record<string, string | number | boolean | string[]>; query?: Record<string, string> } = {},
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: "2.0",
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: "",
    queryStringParameters: opts.query,
    headers: { "content-type": "application/json" },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    isBase64Encoded: false,
    requestContext: {
      accountId: "123456789012",
      apiId: "api-1",
      domainName: "example.com",
      domainPrefix: "api",
      http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
      requestId: "req-1",
      routeKey: `${method} ${path}`,
      stage: "$default",
      time: "19/Dec/2026:12:00:00 +0000",
      timeEpoch: 1797681600000,
      authorizer: opts.claims
        ? {
            jwt: {
              claims: opts.claims as Record<string, string | number | boolean | string[]>,
              scopes: [],
            },
          }
        : (undefined as never),
    },
  };
}

const adminClaims = { sub: "owner-1", "cognito:groups": ["ADMIN"] };

describe("model rules", () => {
  it("validates model steps and setModel input", () => {
    assert.equal(isValidModelStep("bible"), true);
    assert.equal(isValidModelStep("unknownStep"), false);

    assert.equal(validateSetModel("bible", { provider: "mock", model: "mock" }, "dev").ok, true);
    const mockOnLive = validateSetModel("image", { provider: "mock", model: "mock" }, "live");
    assert.equal(mockOnLive.ok, false);
    if (!mockOnLive.ok) assert.ok(mockOnLive.error.type === "Policy" || mockOnLive.error.type === "Validation");

    const badParams = validateSetModel("image", { provider: "openrouter", model: "m", params: { model: "evil" } }, "live");
    assert.equal(badParams.ok, false);
    if (!badParams.ok) assert.equal(badParams.error.type, "Validation");

    const longFallback = validateSetModel(
      "bible",
      { provider: "openrouter", model: "m", fallbackModel: "x".repeat(201) },
      "live",
    );
    assert.equal(longFallback.ok, false);

    const badProvider = validateSetModel("bible", { provider: "openai", model: "gpt-4" }, "dev");
    assert.equal(badProvider.ok, false);
    const badStep = validateSetModel("bad", { provider: "mock", model: "mock" }, "dev");
    assert.equal(badStep.ok, false);
  });

  it("strictly validates ModelSettingDtoSchema", () => {
    const valid = {
      step: "bible" as const,
      provider: "mock" as const,
      model: "mock-model",
      params: {},
      source: "channel" as const,
      timestamp: 1000,
    };
    assert.equal(ModelSettingDtoSchema.safeParse(valid).success, true);
    assert.equal(ModelSettingDtoSchema.safeParse({ ...valid, extra: true }).success, false);
  });
});

describe("model routes", () => {
  it("serves the channel overrides and the model list", async () => {
    const calls: Array<{ op: string; payload: object }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as object });
        if (op === "ai.query.models") return ok([validModelSettingDto]) as never;
        if (op === "ai.command.setModel") return ok(validModelSettingDto) as never;
        return ok([{ id: "mock" }]) as never;
      },
    };
    const handler = createAiApiHandler(invoker, "dev");
    const claims = adminClaims;
    assert.equal((await handler(makeEvent("PUT", `/channels/${VALID_ULID}/models/bible`, { claims, body: { provider: "mock", model: "mock" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", `/channels/${VALID_ULID}/models`, { claims }))).statusCode, 200);
    assert.equal((await handler(makeEvent("GET", "/models", { claims, query: { output: "text" } }))).statusCode, 200);
    assert.deepEqual(calls, [
      { op: "ai.command.setModel", payload: { provider: "mock", model: "mock", params: {}, channelId: VALID_ULID, step: "bible" } },
      { op: "ai.query.models", payload: { channelId: VALID_ULID } },
      { op: "ai.query.listModels", payload: { output: "text" } },
    ]);
  });

  it("the health route needs no login", async () => {
    const handler = createAiApiHandler({ call: async () => assert.fail("must not reach the application") }, "dev");
    assert.equal((await handler(makeEvent("GET", "/ai/health"))).statusCode, 200);
  });
});

describe("prompt routes", () => {
  const claims = adminClaims;
  const prompt = { key: "chapter", template: "Mine", defaultTemplate: "Built in", custom: true, previous: "Before", version: 2, timestamp: 5 };

  function recorded() {
    const calls: Array<{ op: string; payload: object }> = [];
    const invoker: Invoker = {
      async call(_target, op, payload) {
        calls.push({ op, payload: payload as object });
        if (op === "ai.query.prompts") return ok([prompt, { key: "chat", template: "Built in", defaultTemplate: "Built in", custom: false }]) as never;
        return ok(prompt) as never;
      },
    };
    return { calls, handler: createAiApiHandler(invoker, "dev") };
  }

  it("lists, saves and resets a prompt", async () => {
    const { calls, handler } = recorded();
    const listed = await handler(makeEvent("GET", "/prompts", { claims }));
    assert.equal(listed.statusCode, 200);
    assert.deepEqual((JSON.parse(listed.body ?? "") as { data: object[] }).data[0], prompt);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "  Mine\n" } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "Mine", timestamp: 5 } }))).statusCode, 200);
    assert.equal((await handler(makeEvent("DELETE", "/prompts/chapter", { claims }))).statusCode, 200);
    assert.deepEqual(calls, [
      { op: "ai.query.prompts", payload: {} },
      { op: "ai.command.savePrompt", payload: { key: "chapter", template: "Mine" } },
      { op: "ai.command.savePrompt", payload: { key: "chapter", template: "Mine", timestamp: 5 } },
      { op: "ai.command.resetPrompt", payload: { key: "chapter" } },
    ]);
  });

  it("answers 400 to an empty, too long or malformed template and accepts 8000 chars", async () => {
    const { calls, handler } = recorded();
    for (const body of [{}, { template: "" }, { template: " \n " }, { template: "x".repeat(8001) }, { template: 1 }, { template: "x", key: "chat" }, { template: "x", timestamp: "5" }]) {
      assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: body as JsonValue }))).statusCode, 400);
    }
    assert.equal(calls.length, 0);
    assert.equal((await handler(makeEvent("PUT", "/prompts/chapter", { claims, body: { template: "x".repeat(8000) } }))).statusCode, 200);
  });

  it("answers 404 to an unknown key", async () => {
    const { calls, handler } = recorded();
    for (const key of ["script", "thumbnail", "constructor", "Chapter"]) {
      assert.equal((await handler(makeEvent("PUT", `/prompts/${key}`, { claims, body: { template: "x" } }))).statusCode, 404, key);
      assert.equal((await handler(makeEvent("DELETE", `/prompts/${key}`, { claims }))).statusCode, 404, key);
    }
    assert.equal(calls.length, 0);
  });

  it("needs a login and never exposes storage fields", async () => {
    assert.equal((await recorded().handler(makeEvent("GET", "/prompts"))).statusCode, 401);
    const leaky: Invoker = { async call() { return ok([{ ...prompt, owner: "secret-owner" }]) as never; } };
    const res = await createAiApiHandler(leaky, "dev")(makeEvent("GET", "/prompts", { claims }));
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(res.body ?? "", /secret-owner/);
  });
});
