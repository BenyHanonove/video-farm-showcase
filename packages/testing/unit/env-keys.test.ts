// Node test runner and filesystem scan
import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

// Canonical env keys
import { EnvKey } from "@vf/shared";

// Folders whose code reads or sets environment variables
const ROOTS = ["services", "packages/shared/src", "packages/runtime/src", "scripts", "packages/testing/pipeline"];

// Owned by the shell or the CI runner, not by this project
const EXTERNAL = new Set(["PATH", "CI", "AWS_PROFILE"]);

// Direct reads, loadConfig specs, and Lambda environment entries
const PATTERNS = [
  /process\.env(?:\.|\[")([A-Z][A-Z0-9_]+)/g,
  /^\s+([A-Z][A-Z0-9_]+): \{ (?:required|default)/gm,
  /^\s+([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+):/gm,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".sst") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|js)$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

describe("EnvKey", () => {
  it("lists every environment variable the code reads or sets", () => {
    const known = new Set<string>(Object.values(EnvKey));
    const missing = new Set<string>();
    for (const file of ROOTS.flatMap(sourceFiles)) {
      const source = readFileSync(file, "utf8");
      // Object-literal keys count only where Lambda environments are declared
      const isInfra = /\/infra\/|sst\.config\.ts$/.test(file);
      for (const pattern of isInfra ? PATTERNS : PATTERNS.slice(0, 2)) {
        for (const match of source.matchAll(pattern)) {
          const name = match[1]!;
          if (!known.has(name) && !EXTERNAL.has(name)) missing.add(name);
        }
      }
    }
    assert.deepEqual([...missing].sort(), []);
  });
});
