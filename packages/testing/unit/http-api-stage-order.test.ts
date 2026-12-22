import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

describe("shared HTTP API stage ordering", () => {
  // AWS rejects route settings for a route that does not exist yet (first create only)
  it("creates the stage after the public routes it throttles", () => {
    const src = readFileSync(join(process.cwd(), "packages/runtime/src/infra/httpApi.infra.ts"), "utf8");
    assert.match(src, /publicRouteResources\.push\(new aws\.apigatewayv2\.Route\(/);
    assert.match(src, /\}, \{ dependsOn: publicRouteResources \}\);/);
  });
});
