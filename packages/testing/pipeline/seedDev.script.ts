// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// Shared structured logger
import { logger } from "@vf/shared";

// Seed minimal fixtures required by dev lifecycle tests
export async function seedDev(): Promise<void> {
  // No downstream service tables exist yet; T3+ adds channel/model fixtures here
  process.stdout.write("seed:dev complete (no service fixtures required yet).\n");
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("seedDev.script")) {
  void (async () => {
    try {
      await seedDev();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
