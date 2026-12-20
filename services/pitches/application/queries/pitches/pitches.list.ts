// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// List pitches filtered by status (default pending_review), optional channelId, and cursor (read-only)
export async function listPitchesQuery(
  invoker: Invoker,
  input: { status?: string; channelId?: string; limit?: number; cursor?: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ items: PitchDto[]; nextCursor?: string }>> {
  return invoker.call<{ items: PitchDto[]; nextCursor?: string }>(
    "infrastructure",
    "pitchRepo.list",
    {
      status: input.status || "pending_review",
      channelId: input.channelId,
      limit: input.limit,
      cursor: input.cursor,
    },
    ctx,
  );
}
