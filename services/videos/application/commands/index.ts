// Shared types
import type { Invoker, LayerRegistry, Visuals } from "@vf/shared";

// Script and chat contracts
import type { SaveScriptRequest, VideoChatRequest } from "@vf/videos/domain/videos.contract";

// Command handlers
import { startBuildCommand } from "@vf/videos/application/commands/build/build.start";
import { approveVideoCommand } from "@vf/videos/application/commands/video/video.approve";
import { approveScriptCommand } from "@vf/videos/application/commands/video/video.approveScript";
import { archiveVideoCommand } from "@vf/videos/application/commands/video/video.archive";
import { markPublishedCommand } from "@vf/videos/application/commands/video/video.publish";
import { rejectVideoCommand } from "@vf/videos/application/commands/video/video.reject";
import { requestChangesCommand } from "@vf/videos/application/commands/video/video.requestChanges";
import { rerenderVideoCommand } from "@vf/videos/application/commands/video/video.rerender";
import { retryVideoCommand } from "@vf/videos/application/commands/video/video.retry";
import { rewriteScriptCommand } from "@vf/videos/application/commands/video/video.rewriteScript";
import { saveScriptCommand } from "@vf/videos/application/commands/video/video.saveScript";
import { applyVideoChatCommand, undoVideoChatCommand } from "@vf/videos/application/commands/videoChat/videoChat.change";
import { sendVideoChatCommand } from "@vf/videos/application/commands/videoChat/videoChat.send";

// Register all production command handlers
export function productionCommands(invoker: Invoker): LayerRegistry {
  return {
    "videos.command.startBuild": (payload, ctx) =>
      startBuildCommand(invoker, payload as { channelId: string; pitchId: string; visuals?: Visuals }, ctx),
    "videos.command.retry": (payload, ctx) =>
      retryVideoCommand(invoker, payload as { id: string; resumeFrom?: string }, ctx),
    "videos.command.approve": (payload, ctx) =>
      approveVideoCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "videos.command.archive": (payload, ctx) => archiveVideoCommand(invoker, payload as { id: string }, ctx),
    "videos.command.requestChanges": (payload, ctx) =>
      requestChangesCommand(
        invoker,
        payload as { id: string; text: string; scope: "metadata" | "thumbnail" | "rebuild"; timestamp: number },
        ctx,
      ),
    "videos.command.saveScript": (payload, ctx) =>
      saveScriptCommand(invoker, payload as SaveScriptRequest & { id: string }, ctx),
    "videos.command.approveScript": (payload, ctx) =>
      approveScriptCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "videos.command.rewriteScript": (payload, ctx) =>
      rewriteScriptCommand(invoker, payload as { id: string; comment: string; timestamp: number }, ctx),
    "videos.command.rerender": (payload, ctx) =>
      rerenderVideoCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "videos.command.sendChat": (payload, ctx) =>
      sendVideoChatCommand(invoker, payload as VideoChatRequest & { id: string }, ctx),
    "videos.command.applyChat": (payload, ctx) =>
      applyVideoChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "videos.command.undoChat": (payload, ctx) =>
      undoVideoChatCommand(invoker, payload as { id: string; messageId: string }, ctx),
    "videos.command.reject": (payload, ctx) =>
      rejectVideoCommand(invoker, payload as { id: string; timestamp: number; reason?: string }, ctx),
    "videos.command.markPublished": (payload, ctx) =>
      markPublishedCommand(invoker, payload as { id: string; youtubeVideoId: string; timestamp: number }, ctx),
  };
}
