// Shared invoker port, EventBridge publisher, and response types
import { publishEvent, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain pitch DTO type
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";

// Approve a pending_review pitch and publish pitch.approved
export async function approvePitchCommand(
  invoker: Invoker,
  input: { id: string; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<PitchDto>> {
  const approved = await invoker.call<PitchDto>("infrastructure", "pitchRepo.approve", input, ctx);
  if (!approved.ok) return approved;

  await publishEvent(
    invoker,
    "pitch.approved",
    {
      channelId: approved.data.channelId,
      pitchId: approved.data.id,
      revision: approved.data.revision,
      ownerId: ctx.ownerId,
    },
    ctx,
  );

  return approved;
}
