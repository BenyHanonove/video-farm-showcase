import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { youtubeRoutes } from "@vf/youtube/api/routes/routes";
import { productionRoutes } from "@vf/videos/api/routes/routes";

// Every service with an API exposes a public health route on the shared API
describe("service health endpoints", () => {
  it("youtube registers a public GET /youtube/health on the shared API", () => {
    const route = youtubeRoutes.find((r) => r.method === "GET" && r.path === "/youtube/health");
    assert.equal(route?.auth, false);
    const infra = readFileSync(join(process.cwd(), "services/youtube/infra/api.infrastructure.ts"), "utf8");
    assert.match(infra, /GET \/youtube\/health/);
  });

  it("videos registers a public GET /videos/health on the shared API", () => {
    const route = productionRoutes.find((r) => r.method === "GET" && r.path === "/videos/health");
    assert.equal(route?.auth, false);
    const infra = readFileSync(join(process.cwd(), "services/videos/infra/api.infrastructure.ts"), "utf8");
    assert.match(infra, /GET \/videos\/health/);
  });
});
