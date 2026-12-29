// Shared types
import type { Invoker, JsonValue, LayerRegistry } from "@vf/shared";

// Domain input types
import type { CreateChannelInput, UpdateChannelInput } from "@vf/channels/domain/channel/channel.types";

// Command handlers
import { approveBibleCommand } from "@vf/channels/application/commands/bible/bible.approve";
import { editBibleCommand } from "@vf/channels/application/commands/bible/bible.edit";
import { generateBibleCommand } from "@vf/channels/application/commands/bible/bible.generate";
import { reviseBibleCommand } from "@vf/channels/application/commands/bible/bible.revise";
import { archiveChannelCommand } from "@vf/channels/application/commands/channel/channel.archive";
import { createChannelCommand } from "@vf/channels/application/commands/channel/channel.create";
import { pauseChannelCommand } from "@vf/channels/application/commands/channel/channel.pause";
import { resumeChannelCommand } from "@vf/channels/application/commands/channel/channel.resume";
import { unarchiveChannelCommand } from "@vf/channels/application/commands/channel/channel.unarchive";
import { updateChannelCommand } from "@vf/channels/application/commands/channel/channel.update";

// Register all channels command handlers
export function channelsCommands(invoker: Invoker): LayerRegistry {
  return {
    "channels.command.create": (payload, ctx) =>
      createChannelCommand(invoker, payload as CreateChannelInput, ctx),
    "channels.command.update": (payload, ctx) =>
      updateChannelCommand(invoker, payload as UpdateChannelInput, ctx),
    "channels.command.pause": (payload, ctx) =>
      pauseChannelCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "channels.command.resume": (payload, ctx) =>
      resumeChannelCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "channels.command.archive": (payload, ctx) =>
      archiveChannelCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "channels.command.unarchive": (payload, ctx) =>
      unarchiveChannelCommand(invoker, payload as { id: string; timestamp: number }, ctx),
    "channels.command.generateBible": (payload, ctx) =>
      generateBibleCommand(invoker, payload as { id: string; hint?: string }, ctx),
    "channels.command.reviseBible": (payload, ctx) =>
      reviseBibleCommand(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
    "channels.command.editBible": (payload, ctx) =>
      editBibleCommand(invoker, payload as { id: string; bible: JsonValue; timestamp: number }, ctx),
    "channels.command.approveBible": (payload, ctx) =>
      approveBibleCommand(invoker, payload as { id: string; timestamp: number }, ctx),
  };
}
