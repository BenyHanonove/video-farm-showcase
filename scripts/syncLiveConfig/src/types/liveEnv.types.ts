// Shared model step types
import type { ModelStep, ModelStepConfig } from "@vf/shared";

// Validated live configuration built from the LIVE_ENV secret
export interface LiveConfig {
  email: string;
  password: string;
  openRouterKey: string;
  alertEmail: string;
  defaults: Record<ModelStep, ModelStepConfig>;
}
