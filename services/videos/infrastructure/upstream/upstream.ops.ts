// Shared contracts, response helpers and types
import {
  AiResolveContractSchema,
  ArtStyleContractSchema,
  ChannelContractSchema,
  DriveTokenContractSchema,
  OpenRouterKeyContractSchema,
  PitchContractSchema,
  type AiResolveContract,
  type ArtStyleContract,
  type ChannelContract,
  type DriveTokenContract,
  type LayerResponse,
  type ModelStep,
  type OpenRouterKeyContract,
  type PitchContract,
  type PromptKey,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime cross-service client
import { callService, type LambdaSendClient } from "@vf/runtime";

// Attempt timeouts sized comfortably inside the 540 s videos infrastructure Lambda
const KEY_ATTEMPT_TIMEOUT_MS = 12_000;
const DRIVE_TOKEN_ATTEMPT_TIMEOUT_MS = 12_000;
const INTERNAL_ATTEMPT_TIMEOUT_MS = 16_000;

// The caller's channel from the channels service
export async function getOwnedChannel(
  client: LambdaSendClient | undefined,
  stage: Stage,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelContract>> {
  const target = { owner: "channels", fn: "internal", stage, attemptTimeoutMs: INTERNAL_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "channel.get", { id }, ctx, ChannelContractSchema);
}

// The caller's art style from the styles service
export async function getOwnedStyle(
  client: LambdaSendClient | undefined,
  stage: Stage,
  id: string,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleContract>> {
  const target = { owner: "styles", fn: "internal", stage, attemptTimeoutMs: INTERNAL_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "style.get", { id }, ctx, ArtStyleContractSchema);
}

// The effective model (and optional owner prompt) from the ai service
export async function resolveAiStep(
  client: LambdaSendClient | undefined,
  stage: Stage,
  input: { channelId?: string; step: ModelStep | "video"; promptKey?: PromptKey },
  ctx: RequestContext,
): Promise<LayerResponse<AiResolveContract>> {
  const target = { owner: "ai", fn: "internal", stage, attemptTimeoutMs: INTERNAL_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "ai.resolve", { ...input }, ctx, AiResolveContractSchema);
}

// The pitch record (with presigned thumbnailUrl) from the pitches service
export async function getPitch(
  client: LambdaSendClient | undefined,
  stage: Stage,
  input: { channelId: string; id: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchContract>> {
  const target = { owner: "pitches", fn: "internal", stage, attemptTimeoutMs: INTERNAL_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "pitch.get", { channelId: input.channelId, pitchId: input.id }, ctx, PitchContractSchema);
}

// The caller's OpenRouter API key from the account service (account caches it for 5 minutes)
export async function fetchOpenRouterKey(
  client: LambdaSendClient | undefined,
  stage: Stage,
  ctx: RequestContext,
): Promise<LayerResponse<OpenRouterKeyContract>> {
  const target = { owner: "account", fn: "openrouterkey", stage, attemptTimeoutMs: KEY_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "secret.openRouterKey", {}, ctx, OpenRouterKeyContractSchema);
}

// Short-lived Google Drive access token from the account service (expiresAt is epoch ms)
export async function fetchDriveAccessToken(
  client: LambdaSendClient | undefined,
  stage: Stage,
  ctx: RequestContext,
): Promise<LayerResponse<DriveTokenContract>> {
  const target = { owner: "account", fn: "drivetoken", stage, attemptTimeoutMs: DRIVE_TOKEN_ATTEMPT_TIMEOUT_MS } as const;
  return callService(client, target, "secret.driveAccessToken", {}, ctx, DriveTokenContractSchema);
}
