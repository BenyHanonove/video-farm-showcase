import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { insightsRoutes } from "@vf/insights/api/routes/routes";
import { productionRoutes } from "@vf/videos/api/routes/routes";

// Every service with an API of its own exposes a public health route
describe("service health endpoints", () => {
  it("insights registers a public GET /health and exposes it on API Gateway", () => {
    const route = insightsRoutes.find((r) => r.method === "GET" && r.path === "/health");
    assert.equal(route?.auth, false);
    const infra = readFileSync(join(process.cwd(), "services/insights/infra/api.infrastructure.ts"), "utf8");
    assert.match(infra, /routeKey: "GET \/health"/);
  });

  it("videos registers a public GET /videos/health on the shared API", () => {
    const route = productionRoutes.find((r) => r.method === "GET" && r.path === "/videos/health");
    assert.equal(route?.auth, false);
    const infra = readFileSync(join(process.cwd(), "services/videos/infra/api.infrastructure.ts"), "utf8");
    assert.match(infra, /GET \/videos\/health/);
  });
});
