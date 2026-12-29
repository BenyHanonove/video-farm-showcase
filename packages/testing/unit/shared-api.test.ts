// Node built-in test runner, assertions and path helpers
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

// Pulumi engine mocks
import * as pulumi from "@pulumi/pulumi";

// Shared env keys and the infra helpers under test
import { EnvKey } from "@vf/shared";
import { attachServiceRoutes, buildCorsConfiguration, createServiceAssetsBucket } from "@vf/runtime/infra/index";

interface RegisteredResource {
  type: string;
  name: string;
  inputs: pulumi.runtime.MockResourceArgs["inputs"];
}
type CreateSharedApi = (stage: "dev" | "live", userPoolId: pulumi.Output<string>, clientId: pulumi.Output<string>) => object;

const previousOrigins = process.env[EnvKey.WebOrigins];

// Run one builder against the Pulumi mocks and return what it registered
async function register(build: () => void | Promise<void>): Promise<RegisteredResource[]> {
  const registered: RegisteredResource[] = [];
  await pulumi.runtime.setMocks({
    newResource: (args) => {
      registered.push({ type: args.type, name: args.name, inputs: args.inputs });
      const computed = { arn: `arn:${args.name}`, apiEndpoint: "https://api.test", executionArn: "arn:exec" };
      return { id: `${args.name}-id`, state: { ...args.inputs, ...computed } };
    },
    call: () => ({ region: "eu-west-1", name: "eu-west-1" }),
  });
  await build();
  // Registration is asynchronous; disconnect() waits for it
  await pulumi.runtime.disconnect();
  return registered;
}

const ofType = (resources: RegisteredResource[], type: string): RegisteredResource[] => resources.filter((r) => r.type.endsWith(`:${type}`));

describe("shared HTTP API of core", () => {
  after(() => {
    if (previousOrigins === undefined) delete process.env[EnvKey.WebOrigins];
    else process.env[EnvKey.WebOrigins] = previousOrigins;
  });

  const build = (stage: "dev" | "live") =>
    register(async () => {
      process.env[EnvKey.WebOrigins] = "https://app.example.com";
      // A computed path keeps the infra files out of the root type-check
      const module: { createSharedApi: CreateSharedApi } = await import(join(process.cwd(), "services/core/infra/api.infrastructure.ts"));
      module.createSharedApi(stage, pulumi.output("pool"), pulumi.output("client"));
    });

  for (const [stage, name] of [["dev", "vf-dev-api"], ["live", "vf-api"]] as const) {
    it(`${stage}: one API with the Cognito authorizer, CORS, throttling and access logs`, async () => {
      const resources = await build(stage);
      const api = ofType(resources, "Api");
      assert.equal(api.length, 1);
      assert.equal(api[0]!.inputs.name, name);
      assert.deepEqual(api[0]!.inputs.corsConfiguration, buildCorsConfiguration("https://app.example.com"));

      const authorizer = ofType(resources, "Authorizer")[0]?.inputs;
      assert.equal(authorizer?.authorizerType, "JWT");
      assert.deepEqual(authorizer?.jwtConfiguration, {
        audiences: ["client"],
        issuer: "https://cognito-idp.eu-west-1.amazonaws.com/pool",
      });

      assert.equal(ofType(resources, "LogGroup")[0]?.inputs.name, `/aws/apigateway/vf-${stage}-api`);
      const apiStage = ofType(resources, "Stage")[0]?.inputs;
      assert.equal(apiStage?.name, "$default");
      assert.deepEqual(apiStage?.defaultRouteSettings, { throttlingBurstLimit: 80, throttlingRateLimit: 40 });
      assert.ok(apiStage?.accessLogSettings.destinationArn);
      // Services attach their own routes
      assert.equal(ofType(resources, "Route").length, 0);
    });
  }

  it("publishes the identifiers that services attach to", async () => {
    const params = ofType(await build("dev"), "Parameter").map((r) => [
      r.inputs.name,
      // The provider wraps parameter values as secrets
      r.inputs.value.value,
    ]);
    assert.deepEqual(Object.fromEntries(params), {
      "/vf/dev/api/id": "SharedHttpApi-id",
      "/vf/dev/api/url": "https://api.test",
      "/vf/dev/api/authorizer-id": "SharedJwtAuthorizer-id",
      "/vf/dev/api/execution-arn": "arn:exec",
    });
  });
});

describe("attachServiceRoutes", () => {
  it("puts JWT on protected routes only and lets this API invoke the function", async () => {
    const resources = await register(() =>
      attachServiceRoutes({
        service: "styles",
        stage: "dev",
        apiId: "api1",
        authorizerId: "auth1",
        executionArn: "arn:exec",
        apiFn: { arn: "arn:fn", name: "vf-dev-styles-api" },
        protectedRoutes: ["GET /art-styles", "PATCH /art-styles/{id}"],
        publicRoutes: ["GET /styles/health"],
      }),
    );
    const routes = ofType(resources, "Route").map((r) => r.inputs);
    assert.deepEqual(
      routes.map((r) => [r.routeKey, r.authorizationType, r.authorizerId]).sort(),
      [
        ["GET /art-styles", "JWT", "auth1"],
        ["GET /styles/health", "NONE", undefined],
        ["PATCH /art-styles/{id}", "JWT", "auth1"],
      ],
    );
    for (const route of routes) {
      assert.equal(route.apiId, "api1");
      assert.equal(route.target, "integrations/StylesApiIntegration-id");
    }
    const integration = ofType(resources, "Integration")[0]?.inputs;
    assert.equal(integration?.integrationUri, "arn:fn");
    const permission = ofType(resources, "Permission")[0]?.inputs;
    assert.equal(permission?.function, "vf-dev-styles-api");
    assert.equal(permission?.principal, "apigateway.amazonaws.com");
    assert.equal(permission?.sourceArn, "arn:exec/*/*");
  });
});

describe("createServiceAssetsBucket", () => {
  const rule = { id: "expire", status: "Enabled" as const, filter: { prefix: "work/" }, expiration: { days: 3 } };
  const build = (isLive: boolean) =>
    register(() => {
      createServiceAssetsBucket(isLive ? "live" : "dev", isLive, "123456789012", "pitches", [rule]);
    });
  // The provider aliases the V2 resources, so match on the logical name
  const named = (resources: RegisteredResource[], name: string) => resources.find((r) => r.name === name)?.inputs;

  it("is private, encrypted and TLS only", async () => {
    const resources = await build(false);
    const bucket = named(resources, "PitchesAssetsBucket");
    assert.equal(bucket?.bucket, "vf-dev-pitches-assets-123456789012");
    assert.equal(bucket?.forceDestroy, true);
    const access = named(resources, "PitchesAssetsPublicAccessBlock");
    for (const key of ["blockPublicAcls", "blockPublicPolicy", "ignorePublicAcls", "restrictPublicBuckets"]) assert.equal(access?.[key], true, key);
    assert.match(named(resources, "PitchesAssetsPolicy")?.policy, /"Effect":"Deny".*"aws:SecureTransport":"false"/);
    assert.deepEqual(named(resources, "PitchesAssetsEncryption")?.rules, [
      { applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } },
    ]);
    assert.deepEqual(named(resources, "PitchesAssetsLifecycle")?.rules, [rule]);
  });

  it("is versioned and kept only on live", async () => {
    assert.equal(named(await build(false), "PitchesAssetsVersioning"), undefined);
    const live = await build(true);
    assert.equal(named(live, "PitchesAssetsBucket")?.bucket, "vf-live-pitches-assets-123456789012");
    assert.equal(named(live, "PitchesAssetsBucket")?.forceDestroy, false);
    assert.deepEqual(named(live, "PitchesAssetsVersioning")?.versioningConfiguration, { status: "Enabled" });
  });
});
