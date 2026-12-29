// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Command handlers
import { completeLinkCommand } from "@vf/youtube/application/commands/link/link.complete";
import { startLinkCommand } from "@vf/youtube/application/commands/link/link.start";
import { syncNowCommand } from "@vf/youtube/application/commands/youtube/youtube.sync";
import { unlinkCommand } from "@vf/youtube/application/commands/youtube/youtube.unlink";

// Register all youtube command handlers
export function youtubeCommands(invoker: Invoker): LayerRegistry {
  return {
    "youtube.command.startLink": (payload, ctx) =>
      startLinkCommand(invoker, payload as { channelId: string; redirectUri: string }, ctx),
    "youtube.command.completeLink": (payload, ctx) =>
      completeLinkCommand(invoker, payload as { code?: string; state?: string }, ctx),
    "youtube.command.unlink": (payload, ctx) =>
      unlinkCommand(invoker, payload as { channelId: string }, ctx),
    "youtube.command.syncNow": (payload, ctx) =>
      syncNowCommand(invoker, payload as { channelId: string }, ctx),
  };
}
