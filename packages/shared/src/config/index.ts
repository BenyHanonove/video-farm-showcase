// Config subject: canonical env keys, config types, and config loader
import { EnvKey } from "@vf/shared/config/src/consts/env.consts";
import { loadConfig } from "@vf/shared/config/src/load.config";
import type {
  ConfigFieldSpec,
  ConfigSpec,
  LastEditor,
  ModelStep,
  ModelStepConfig,
  ProviderName,
} from "@vf/shared/config/src/types/config.types";

export { EnvKey, loadConfig };
export type { ConfigFieldSpec, ConfigSpec, LastEditor, ModelStep, ModelStepConfig, ProviderName };
