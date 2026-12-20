// Shared invoker port and response types
import type { Invoker, JsonValue, LayerResponse, RequestContext } from "@vf/shared";

// Domain DTO types
import type { ChannelDto } from "@vf/channels/domain/channel.domain";

// List all channels owned by the authenticated caller (read-only)
export async function listChannelsQuery(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  return invoker.call<ChannelDto[]>("infrastructure", "channelRepo.list", {}, ctx);
}

// Get a single channel by id (read-only)
export async function getChannelQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.get", input, ctx);
}

// Return effective model settings per step (override or SSM default, read-only)
export async function getChannelModelsQuery(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "modelRepo.listEffective", input, ctx);
}

// List available models filtered by output modality (read-only)
export async function listModelsQuery(
  invoker: Invoker,
  input: { output?: string },
  ctx: RequestContext,
): Promise<LayerResponse<JsonValue | object>> {
  return invoker.call("infrastructure", "ai.listModels", input, ctx);
}
