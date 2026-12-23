// Shared invoker port, EventBridge publisher, and response types
import { ok, publishEvent, type Invoker, type LayerResponse, type RequestContext, type Visuals } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Approve a pending_review pitch atomically and publish pitch.approved (recoverable on publish failure)
export async function approvePitchCommand(
  invoker: Invoker,
  input: { id: string; timestamp?: number; visuals?: Visuals },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const approved = await invoker.call<PitchDto>("infrastructure", "pitchRepo.approve", input, ctx);
  let pitch: PitchDto;

  if (approved.ok) {
    pitch = approved.data;
  } else if (approved.error.type === "Conflict") {
    const existing = await invoker.call<PitchDto>("infrastructure", "pitchRepo.getById", { id: input.id }, ctx);
    if (!existing.ok || existing.data.status !== "approved") {
      return approved;
    }
    pitch = existing.data;
  } else {
    return approved;
  }

  const published = await publishEvent(
    invoker,
    "pitch.approved",
    {
      channelId: pitch.channelId,
      pitchId: pitch.id,
      revision: pitch.revision,
      ownerId: ctx.ownerId,
      ...(input.visuals ? { visuals: input.visuals } : {}),
    },
    ctx,
  );
  if (!published.ok) return published;

  return ok(pitch);
}
