// Shared logger
import { logger } from "@vf/shared";

// Parse --stage <dev|live> CLI flag (defaults to "dev")
export function parseStageArg(argv: readonly string[] = process.argv): "dev" | "live" {
  const idx = argv.indexOf("--stage");
  const stage = idx >= 0 && argv[idx + 1] ? argv[idx + 1]! : "dev";
  if (stage !== "dev" && stage !== "live") {
    throw new Error(`Invalid stage "${stage}". Expected "dev" or "live".`);
  }
  return stage;
}

// Run a CLI script entry point with consistent structured error logging
export function runScriptMain(fn: () => Promise<void>): void {
  void (async () => {
    try {
      await fn();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
