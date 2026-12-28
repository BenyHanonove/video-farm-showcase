// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { getPitchQuery } from "@vf/pitches/application/queries/pitch/pitch.get";
import { getPitchChatQuery } from "@vf/pitches/application/queries/pitchChat/pitchChat.get";
import { listPitchesQuery } from "@vf/pitches/application/queries/pitches/pitches.list";

// Register all pitches query handlers
export function pitchesQueries(invoker: Invoker): LayerRegistry {
  return {
    "pitches.query.list": (payload, ctx) =>
      listPitchesQuery(invoker, (payload ?? {}) as { status?: string; channelId?: string; limit?: number; cursor?: string }, ctx),
    "pitches.query.get": (payload, ctx) =>
      getPitchQuery(invoker, payload as { id: string }, ctx),
    "pitches.query.getChat": (payload, ctx) =>
      getPitchChatQuery(invoker, payload as { id: string }, ctx),
  };
}
