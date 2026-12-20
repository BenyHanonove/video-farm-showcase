// Config subject: app settings, canonical env keys, and config loader
import type {
  LastEditor,
  ModelStep,
  ModelStepConfig,
  ProviderName,
} from "@vf/shared/config/src/app.config";
import { EnvKey } from "@vf/shared/config/src/env.config";
import {
  loadConfig,
  type ConfigFieldSpec,
  type ConfigSpec,
} from "@vf/shared/config/src/load.config";

export { EnvKey, loadConfig };
export type { ConfigFieldSpec, ConfigSpec, LastEditor, ModelStep, ModelStepConfig, ProviderName };
