// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types and upstream channel shape
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import type { CreatePitchRequest } from "@vf/pitches/domain/pitches.contract";
import type { UpstreamChannel } from "@vf/pitches/application/types/pitches.types";

// Create an owner-written pitch on one of the owner's channels; nothing is generated, so any channel status will do
export async function createPitchCommand(
  invoker: Invoker,
  input: CreatePitchRequest & { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const channel = await invoker.call<UpstreamChannel>("infrastructure", "channelRead.get", { id: input.channelId }, ctx);
  if (!channel.ok) return channel;
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.create", input, ctx);
}
