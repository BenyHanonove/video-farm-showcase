// Shared types
import type { Invoker, LayerRegistry, Visuals } from "@vf/shared";

// Command handlers
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { archiveVideoCommand } from "@vf/production/application/commands/video/video.archive";
import { markPublishedCommand } from "@vf/production/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/production/application/commands/video/video.reject";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";

// Register all production command handlers
export function productionCommands(invoker: Invoker): LayerRegistry {
  return {
    "production.command.startBuild": (payload, ctx) =>
      startBuildCommand(invoker, payload as { channelId: string; pitchId: string; visuals?: Visuals }, ctx),
    "production.command.retry": (payload, ctx) =>
      retryVideoCommand(invoker, payload as { id: string; resumeFrom?: string }, ctx),
    "production.command.approve": (payload, ctx) =>
      approveVideoCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "production.command.archive": (payload, ctx) => archiveVideoCommand(invoker, payload as { id: string }, ctx),
    "production.command.requestChanges": (payload, ctx) =>
      requestChangesCommand(
        invoker,
        payload as { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number },
        ctx,
      ),
    "production.command.reject": (payload, ctx) =>
      rejectVideoCommand(invoker, payload as { id: string; timestamp: number; reason?: string }, ctx),
    "production.command.markPublished": (payload, ctx) =>
      markPublishedCommand(invoker, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  };
}
