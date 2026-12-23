import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { insightsRoutes } from "@vf/insights/api/routes/routes";
import { pitchesRoutes } from "@vf/pitches/api/routes/routes";
import { productionRoutes } from "@vf/production/api/routes/routes";

// Every service API exposes a public GET /health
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
