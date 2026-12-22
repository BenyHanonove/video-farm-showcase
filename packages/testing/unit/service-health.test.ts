import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { insightsRoutes } from "@vf/insights/api/routes/routes";
import { pitchesRoutes } from "@vf/pitches/api/routes/routes";
import { productionRoutes } from "@vf/production/api/routes/routes";
import { buildDeployStatements } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

// The live smoke test requires a public GET /health on every service API
describe("service health endpoints", () => {
  const services = { pitches: pitchesRoutes, production: productionRoutes, insights: insightsRoutes };
  for (const [service, routes] of Object.entries(services)) {
    it(`${service} registers a public route and exposes it on API Gateway`, () => {
      const route = routes.find((r) => r.method === "GET" && r.path === "/health");
      assert.equal(route?.auth, false);
      const infra = readFileSync(join(process.cwd(), `services/${service}/infra/api.infrastructure.ts`), "utf8");
      assert.match(infra, /routeKey: "GET \/health"/);
    });
  }
});

describe("live MFA smoke check permission", () => {
  it("lets the live role read users of live pools only", () => {
    const stmt = buildDeployStatements("111122223333", "eu-west-1", "live").find((s) => s.Sid === "ScopedLiveCognitoMfaCheck");
    assert.deepEqual(stmt?.Action, ["cognito-idp:ListUsers", "cognito-idp:AdminGetUser"]);
    assert.deepEqual(stmt?.Condition, { StringEquals: { "aws:ResourceTag/vf:stage": "live" } });
  });
});
