// Typed configuration error
import { ConfigError } from "@vf/shared/errors/index";

// Field specification for a single environment variable
export interface ConfigFieldSpec {
  required: boolean;
  default?: string;
  allowedEmpty?: false;
}

// Map of output config keys to their validation specs
export type ConfigSpec<T extends Record<string, string>> = {
  [K in keyof T]: ConfigFieldSpec;
};

// Validate and materialize environment variables; throws ConfigError naming all missing keys
export function loadConfig<T extends Record<string, ConfigFieldSpec>>(
  env: NodeJS.ProcessEnv,
  spec: T,
): { [K in keyof T]: string } {
  const missing: string[] = [];
  const result: Record<string, string> = {};

  for (const key of Object.keys(spec) as Array<keyof T & string>) {
    const fieldSpec = spec[key]!;
    const raw = env[key];
    const isEmpty = raw === undefined || raw.trim() === "";

    if (!isEmpty) {
      result[key] = raw;
      continue;
    }

    if (fieldSpec.default !== undefined) {
      result[key] = fieldSpec.default;
      continue;
    }

    if (fieldSpec.required) {
      missing.push(key);
      continue;
    }

    result[key] = "";
  }

  if (missing.length > 0) {
    throw new ConfigError(
      `Missing required configuration keys: ${missing.join(", ")}`,
      missing,
    );
  }

  return result as { [K in keyof T]: string };
}
