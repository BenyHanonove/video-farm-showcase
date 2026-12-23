// Shared JSON types
import type { JsonObject } from "@vf/shared";

// Defaults validator, admin rules, and the config type
import { validateDefaults } from "@vf/core/infra/defaultModels.infrastructure";
import { validateAdminPassword } from "@vf/scripts/createAdmin/index";
import { EMAIL_REGEX } from "@vf/scripts/createAdmin/src/consts/createAdmin.consts";
import type { LiveConfig } from "@vf/scripts/syncLiveConfig/src/types/liveEnv.types";

// Template values the owner has not replaced yet
const PLACEHOLDER_REGEX = /change_me|example\.com/i;

// Pipeline steps served by the chat model
const CHAT_STEPS = [
  "bible",
  "pitch",
  "revision",
  "research",
  "script",
  "scenes",
  "imagePrompt",
  "metadata",
] as const;

// Parse KEY=value lines: split on the first "=" and strip one pair of matching quotes
export function parseEnvFile(raw: string): ReadonlyMap<string, string> {
  const env = new Map<string, string>();
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trim();
    const split = line.indexOf("=");
    if (line.startsWith("#") || split < 1) continue;
    const value = line.slice(split + 1).trim();
    env.set(line.slice(0, split).trim(), value.replace(/^(["'])(.*)\1$/, "$2"));
  }
  return env;
}

// Read a required variable; errors name it and never include its value
function requireVar(env: ReadonlyMap<string, string>, name: string): string {
  const value = env.get(name);
  if (value === undefined || value.trim() === "") {
    throw new Error(`LIVE_ENV is missing ${name}.`);
  }
  if (PLACEHOLDER_REGEX.test(value)) {
    throw new Error(`LIVE_ENV ${name} still holds a placeholder value.`);
  }
  return value;
}

// Read a required variable that must look like an email address
function requireEmail(env: ReadonlyMap<string, string>, name: string): string {
  const value = requireVar(env, name);
  if (!EMAIL_REGEX.test(value)) {
    throw new Error(`LIVE_ENV ${name} is not an email address.`);
  }
  return value;
}

// Read the admin password and apply the admin password policy
function requirePassword(env: ReadonlyMap<string, string>, name: string): string {
  const value = requireVar(env, name);
  try {
    return validateAdminPassword(value);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : "Invalid password.";
    throw new Error(`LIVE_ENV ${name}: ${reason}`, { cause: err });
  }
}

// The only value the pipeline exports: the deploy needs it before the full config is applied
export function readAlertEmail(env: ReadonlyMap<string, string>): string {
  return requireEmail(env, "ALERT_EMAIL");
}

// Validate every variable and build the live configuration before anything is written
export function buildLiveConfig(env: ReadonlyMap<string, string>): LiveConfig {
  const email = requireEmail(env, "VF_EMAIL");
  const password = requirePassword(env, "VF_PASSWORD");
  const openRouterKey = requireVar(env, "OPENROUTER_API_KEY");
  const alertEmail = readAlertEmail(env);

  const chat = { provider: "openrouter", model: requireVar(env, "CHAT_MODEL"), params: {} };
  const image = { provider: "openrouter", model: requireVar(env, "IMAGE_MODEL"), params: {} };
  const steps: JsonObject = {
    image,
    thumbnail: image,
    voice: {
      provider: "openrouter",
      model: requireVar(env, "SPEECH_MODEL"),
      params: { voice: requireVar(env, "TTS_VOICE") },
    },
  };
  for (const step of CHAT_STEPS) steps[step] = chat;

  return {
    email,
    password,
    openRouterKey,
    alertEmail,
    defaults: validateDefaults(steps, "live"),
  };
}
