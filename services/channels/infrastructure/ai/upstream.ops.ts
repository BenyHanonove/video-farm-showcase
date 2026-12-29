// Shared reply contracts, response helpers and types
import {
  AiResolveContractSchema,
  err,
  ok,
  OpenRouterKeyContractSchema,
  type LayerResponse,
  type ModelStepConfig,
  type OpenRouterKeyContract,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime client for other services
import { callService, type LambdaSendClient } from "@vf/runtime";

// Domain type
import type { BibleStep } from "@vf/channels/domain/bible/bible.types";

// Three key attempts and two full chat calls (240 s each) stay inside the 540 s infrastructure Lambda
const KEY_ATTEMPT_TIMEOUT_MS = 12_000;
const RESOLVE_ATTEMPT_TIMEOUT_MS = 16_000;

// Model and own instructions of a bible job, as the ai service resolves them
export async function resolveBibleStep(
  client: LambdaSendClient | undefined,
  stage: Stage,
  input: { channelId: string; promptKey: "bible" | "bibleRevision" },
  ctx: RequestContext,
): Promise<LayerResponse<BibleStep>> {
  const target = { owner: "ai", fn: "internal", stage, attemptTimeoutMs: RESOLVE_ATTEMPT_TIMEOUT_MS } as const;
  const res = await callService(client, target, "ai.resolve", { ...input, step: "bible" }, ctx, AiResolveContractSchema);
  if (!res.ok) return res;
  const { model, prompt } = res.data;
  if (model === null) return err("Validation", "No model is configured for the bible");
  return ok({ setting: model as ModelStepConfig, ...(prompt === undefined ? {} : { instructions: prompt }) });
}

// The key the caller's AI calls are paid with; account caches it, so it is not kept here
export async function fetchOpenRouterKey(
  client: LambdaSendClient | undefined,
  stage: Stage,
  ctx: RequestContext,
): Promise<LayerResponse<OpenRouterKeyContract>> {
  const target = { owner: "account", fn: "openrouterkey", stage, attemptTimeoutMs: KEY_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "secret.openRouterKey", {}, ctx, OpenRouterKeyContractSchema);
}
