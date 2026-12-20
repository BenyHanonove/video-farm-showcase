// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Command handlers
import { completeLinkCommand } from "@vf/insights/application/commands/link/link.complete";
import { startLinkCommand } from "@vf/insights/application/commands/link/link.start";
import { syncNowCommand } from "@vf/insights/application/commands/youtube/youtube.sync";
import { unlinkCommand } from "@vf/insights/application/commands/youtube/youtube.unlink";

// Register all insights command handlers
export function insightsCommands(invoker: Invoker): LayerRegistry {
  return {
    "insights.command.startLink": (payload, ctx) =>
      startLinkCommand(invoker, payload as { channelId: string; redirectUri: string }, ctx),
    "insights.command.completeLink": (payload, ctx) =>
      completeLinkCommand(invoker, payload as { code?: string; state?: string }, ctx),
    "insights.command.unlink": (payload, ctx) =>
      unlinkCommand(invoker, payload as { channelId: string }, ctx),
    "insights.command.syncNow": (payload, ctx) =>
      syncNowCommand(invoker, payload as { channelId: string }, ctx),
  };
}
