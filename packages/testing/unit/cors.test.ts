// Node built-in test runner and assertions
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it } from "node:test";

// Pulumi mock runtime
import * as pulumi from "@pulumi/pulumi";

// CORS builder under test
import { ConfigError, EnvKey } from "@vf/shared";
import { buildCorsConfiguration } from "@vf/runtime/infra/index";

describe("buildCorsConfiguration", () => {
  it("is off for an unset, empty or blank value", () => {
    for (const raw of [undefined, "", "   ", "\n", " , ,"]) {
      assert.equal(buildCorsConfiguration(raw), undefined);
    }
  });

  it("allows exactly the listed origins, methods and headers, without credentials", () => {
    assert.deepEqual(buildCorsConfiguration("https://app.example.com"), {
      allowOrigins: ["https://app.example.com"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowHeaders: ["authorization", "content-type"],
      maxAge: 3600,
    });
  });

  it("tolerates spaces, a trailing slash and uppercase, and removes duplicates", () => {
    const cors = buildCorsConfiguration(
      " https://app.example.com/ , https://APP.example.com,\nhttps://b.example.com:8443,http://localhost:5173/,",
    );
    assert.deepEqual(cors?.allowOrigins, [
      "https://app.example.com",
      "https://b.example.com:8443",
      "http://localhost:5173",
    ]);
  });

  const rejected = [
    // Wildcards
    "*", "https://*", "http://*", "https://*.example.com", "https://app.*.com", "https://app.example.com:*", "https://%2a.example.com",
    // Not an origin
    "null", "app.example.com", "//app.example.com", "https://", "https:app.example.com", "https:/app.example.com",
    "https://app.example.com/path", "https://app.example.com//", "https://app.example.com/.", "https://app.example.com?", "https://app.example.com?a=1", "https://app.example.com#x",
    "https://app.example.com\\x", "https://a.example.com https://b.example.com", "https://app.exa\nmple.com", "https://a.example.com;https://b.example.com",
    // Userinfo
    "https://user@app.example.com", "https://user:pass@app.example.com", "https://app.example.com@evil.com", "https://@app.example.com",
    // Schemes
    "http://app.example.com", "http://127.0.0.1:5173", "http://localhost.evil.com", "http://localhost@evil.com", "http://sub.localhost",
    "ftp://app.example.com", "file://app", "javascript:alert(1)", "chrome-extension://abc",
    // Hosts and ports a browser would write differently
    "https://[::1]", "http://[::1]:5173", "https://app.example.com.", "https://.example.com", "https://a..com", "https://bücher.example",
    "https://app.example.com:443", "http://localhost:80", "https://app.example.com:", "https://app.example.com:99999", "https://app.example.com:08443", "https://0x7f.1",
  ];
  for (const entry of rejected) {
    it(`rejects ${JSON.stringify(entry)}, also next to a valid origin`, () => {
      assert.throws(() => buildCorsConfiguration(entry), ConfigError);
      assert.throws(() => buildCorsConfiguration(`https://ok.example.com,${entry}`), ConfigError);
    });
  }

  it("names the variable and the position, and does not print the value", () => {
    assert.throws(
      () => buildCorsConfiguration("https://ok.example.com,https://user:hunter2@app.example.com"),
      (err: Error) =>
        err instanceof ConfigError &&
        err.keys.includes(EnvKey.WebOrigins) &&
        /WEB_ORIGINS entry 2/.test(err.message) &&
        !err.message.includes("hunter2"),
    );
  });
});

// Minimal shapes of what the four API builders need and what Pulumi registers
interface RegisteredResource {
  type: string;
  name: string;
  inputs: {
    name?: string;
    protocolType?: string;
    routeKey?: string;
    corsConfiguration?: { allowOrigins: string[] };
  };
}
interface FakeFunction {
  arn: string;
  name: string;
  nodes: { role: { name: string } };
}
type CreateApi = (stage: "dev" | "live", fn: FakeFunction, pool: string, client: string, bus: string) => object;

const SERVICES = [
  { svc: "channels", exportName: "createChannelsApi", logicalName: "ChannelsHttpApi" },
  { svc: "pitches", exportName: "createPitchesApi", logicalName: "PitchesHttpApi" },
  { svc: "production", exportName: "createProductionApi", logicalName: "ProductionHttpApi" },
  { svc: "insights", exportName: "createInsightsApi", logicalName: "InsightsHttpApi" },
];
const API_TYPE = "aws:apigatewayv2/api:Api";
const ROUTE_TYPE = "aws:apigatewayv2/route:Route";

describe("CORS on the four APIs", () => {
  const previous = process.env[EnvKey.WebOrigins];
  let registered: RegisteredResource[] = [];

  // Fresh mocks per build: disconnect() below ends the previous connection
  async function connectMocks(): Promise<void> {
    await pulumi.runtime.setMocks({
      newResource: (args) => {
        registered.push({ type: args.type, name: args.name, inputs: args.inputs });
        return { id: `${args.name}-id`, state: { ...args.inputs, arn: `arn:${args.name}` } };
      },
      call: () => ({ region: "eu-west-1", name: "eu-west-1" }),
    });
  }

  after(() => {
    if (previous === undefined) delete process.env[EnvKey.WebOrigins];
    else process.env[EnvKey.WebOrigins] = previous;
  });

  // Build one service API with the given variable and return what was registered
  async function build(svc: string, exportName: string, origins: string | undefined): Promise<RegisteredResource[]> {
    registered = [];
    await connectMocks();
    if (origins === undefined) delete process.env[EnvKey.WebOrigins];
    else process.env[EnvKey.WebOrigins] = origins;
    // A computed path keeps the infra files, which need SST globals, out of the root type-check
    const path = join(process.cwd(), "services", svc, "infra", "api.infrastructure.ts");
    const module: Record<string, CreateApi> = await import(path);
    const fn = { arn: "arn:fn", name: "fn", nodes: { role: { name: "role" } } };
    module[exportName]!("dev", fn, "pool", "client", "bus");
    // Registration is asynchronous; disconnect() waits for it
    await pulumi.runtime.disconnect();
    return registered;
  }

  for (const { svc, exportName, logicalName } of SERVICES) {
    it(`${svc}: no CORS block when the variable is unset or empty`, async () => {
      for (const origins of [undefined, ""]) {
        const apis = (await build(svc, exportName, origins)).filter((r) => r.type === API_TYPE);
        assert.equal(apis.length, 1);
        assert.equal(apis[0]!.inputs.corsConfiguration, undefined);
      }
    });

    it(`${svc}: passes the listed origins and keeps the API identity`, async () => {
      const resources = await build(svc, exportName, "https://app.example.com");
      const api = resources.find((r) => r.type === API_TYPE);
      assert.deepEqual(api?.inputs.corsConfiguration, buildCorsConfiguration("https://app.example.com"));
      assert.equal(api?.name, logicalName);
      assert.equal(api?.inputs.name, `vf-dev-${svc}-api`);
      assert.equal(api?.inputs.protocolType, "HTTP");
    });

    it(`${svc}: no route captures the preflight that API Gateway answers`, async () => {
      const keys = (await build(svc, exportName, undefined))
        .filter((r) => r.type === ROUTE_TYPE)
        .map((r) => r.inputs.routeKey ?? "");
      assert.ok(keys.length > 1);
      assert.deepEqual(keys.filter((key) => !/^(GET|POST|PUT|PATCH|DELETE) \//.test(key)), []);
    });

    it(`${svc}: a bad origin fails the deploy`, async () => {
      await assert.rejects(build(svc, exportName, "*"), /WEB_ORIGINS entry 1/);
    });
  }
});
