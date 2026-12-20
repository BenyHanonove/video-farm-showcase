// Shared env keys, stage type, and typed configuration error
import { EnvKey } from "@vf/shared/config/index";
import type { Stage } from "@vf/shared/contracts/index";
import { ConfigError } from "@vf/shared/errors/index";

// Fail closed unless STAGE is explicitly "dev" or "live"
export function requireStage(raw: string | undefined): Stage {
  if (raw === "dev" || raw === "live") {
    return raw;
  }
  throw new ConfigError('STAGE must be "dev" or "live"', [EnvKey.Stage]);
}
