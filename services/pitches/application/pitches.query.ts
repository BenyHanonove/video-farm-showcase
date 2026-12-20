// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// List pitches filtered by status (default pending_review) and optional channelId (read-only)
export async function listPitchesQuery(
  invoker: Invoker,
  input: { status?: string; channelId?: string; limit?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto[]>> {
  return invoker.call<PitchDto[]>(
    "infrastructure",
    "pitchRepo.list",
    {
      status: input.status || "pending_review",
      channelId: input.channelId,
      limit: input.limit,
    },
    ctx,
  );
}

// Get a single pitch by id (read-only)
export async function getPitchQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  return invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", input, ctx);
}
