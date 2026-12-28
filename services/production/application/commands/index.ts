// Shared types
import type { Invoker, LayerRegistry, Visuals } from "@vf/shared";

// Script and chat contracts
import type { SaveScriptRequest, VideoChatRequest } from "@vf/production/domain/production.contract";

// Command handlers
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { approveScriptCommand } from "@vf/production/application/commands/video/video.approveScript";
import { archiveVideoCommand } from "@vf/production/application/commands/video/video.archive";
import { markPublishedCommand } from "@vf/production/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/production/application/commands/video/video.reject";
import { requestChangesCommand } from "@vf/production/application/commands/video/video.requestChanges";
import { rerenderVideoCommand } from "@vf/production/application/commands/video/video.rerender";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { rewriteScriptCommand } from "@vf/production/application/commands/video/video.rewriteScript";
import { saveScriptCommand } from "@vf/production/application/commands/video/video.saveScript";
import { applyVideoChatCommand, undoVideoChatCommand } from "@vf/production/application/commands/videoChat/videoChat.change";
import { sendVideoChatCommand } from "@vf/production/application/commands/videoChat/videoChat.send";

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
    "production.command.saveScript": (payload, ctx) =>
      saveScriptCommand(invoker, payload as SaveScriptRequest & { id: string }, ctx),
    "production.command.approveScript": (payload, ctx) =>
      approveScriptCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "production.command.rewriteScript": (payload, ctx) =>
      rewriteScriptCommand(invoker, payload as { id: string; comment: string; timestamp: number }, ctx),
    "production.command.rerender": (payload, ctx) =>
      rerenderVideoCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "production.command.sendChat": (payload, ctx) =>
      sendVideoChatCommand(invoker, payload as VideoChatRequest & { id: string }, ctx),
    "production.command.applyChat": (payload, ctx) =>
      applyVideoChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "production.command.undoChat": (payload, ctx) =>
      undoVideoChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "production.command.reject": (payload, ctx) =>
      rejectVideoCommand(invoker, payload as { id: string; timestamp: number; reason?: string }, ctx),
    "production.command.markPublished": (payload, ctx) =>
      markPublishedCommand(invoker, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  };
}
