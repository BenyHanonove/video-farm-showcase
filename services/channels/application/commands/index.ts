// Shared types
import type { Invoker, JsonObject, JsonValue, LayerRegistry, PromptKey } from "@vf/shared";

// Domain input types
import type { CreateArtStyleRequest, UpdateArtStyleInput } from "@vf/channels/domain/artStyle/artStyle.schema";
import type { CreateChannelInput, UpdateChannelInput } from "@vf/channels/domain/channel/channel.types";
import type { SavePromptInput } from "@vf/channels/domain/prompt/prompt.schema";

// Command handlers
import { createArtStyleCommand } from "@vf/channels/application/commands/artStyle/artStyle.create";
import { deleteArtStyleCommand } from "@vf/channels/application/commands/artStyle/artStyle.delete";
import { updateArtStyleCommand } from "@vf/channels/application/commands/artStyle/artStyle.update";
import { approveBibleCommand } from "@vf/channels/application/commands/bible/bible.approve";
import { editBibleCommand } from "@vf/channels/application/commands/bible/bible.edit";
import { generateBibleCommand } from "@vf/channels/application/commands/bible/bible.generate";
import { reviseBibleCommand } from "@vf/channels/application/commands/bible/bible.revise";
import { saveCatalogModelCommand } from "@vf/channels/application/commands/catalog/catalog.save";
import { archiveChannelCommand } from "@vf/channels/application/commands/channel/channel.archive";
import { createChannelCommand } from "@vf/channels/application/commands/channel/channel.create";
import { pauseChannelCommand } from "@vf/channels/application/commands/channel/channel.pause";
import { resumeChannelCommand } from "@vf/channels/application/commands/channel/channel.resume";
import { unarchiveChannelCommand } from "@vf/channels/application/commands/channel/channel.unarchive";
import { updateChannelCommand } from "@vf/channels/application/commands/channel/channel.update";
import { authorizeDriveCommand } from "@vf/channels/application/commands/drive/drive.authorize";
import { completeDriveCommand } from "@vf/channels/application/commands/drive/drive.complete";
import { disconnectDriveCommand } from "@vf/channels/application/commands/drive/drive.disconnect";
import { setModelCommand } from "@vf/channels/application/commands/model/model.set";
import { resetPromptCommand } from "@vf/channels/application/commands/prompt/prompt.reset";
import { savePromptCommand } from "@vf/channels/application/commands/prompt/prompt.save";
import { deleteKeyCommand } from "@vf/channels/application/commands/user/user.deleteKey";
import { saveKeyCommand } from "@vf/channels/application/commands/user/user.saveKey";
import { selectModelsCommand } from "@vf/channels/application/commands/user/user.selectModels";

// Register all channels command handlers
export function channelsCommands(invoker: Invoker): LayerRegistry {
  return {
    "channels.command.create": (payload, ctx) =>
      createChannelCommand(invoker, payload as CreateChannelInput, ctx),
    "channels.command.createArtStyle": (payload, ctx) =>
      createArtStyleCommand(invoker, payload as CreateArtStyleRequest, ctx),
    "channels.command.updateArtStyle": (payload, ctx) =>
      updateArtStyleCommand(invoker, payload as UpdateArtStyleInput, ctx),
    "channels.command.deleteArtStyle": (payload, ctx) =>
      deleteArtStyleCommand(invoker, payload as { id: string }, ctx),
    "channels.command.savePrompt": (payload, ctx) => savePromptCommand(invoker, payload as SavePromptInput, ctx),
    "channels.command.resetPrompt": (payload, ctx) =>
      resetPromptCommand(invoker, payload as { key: PromptKey }, ctx),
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
    "channels.command.setModel": (payload, ctx) =>
      setModelCommand(invoker, payload as { channelId: string; step: string }, ctx),
    "channels.command.saveCatalogModel": (payload, ctx) =>
      saveCatalogModelCommand(invoker, payload as JsonObject, ctx),
    "channels.command.selectModels": (payload, ctx) =>
      selectModelsCommand(invoker, payload as JsonObject, ctx),
    "channels.command.deleteKey": (_payload, ctx) => deleteKeyCommand(invoker, ctx),
    "channels.command.saveKey": (payload, ctx) => saveKeyCommand(invoker, payload as JsonObject, ctx),
    "channels.command.authorizeDrive": (payload, ctx) => authorizeDriveCommand(invoker, payload as JsonObject, ctx),
    "channels.command.completeDrive": (payload, ctx) => completeDriveCommand(invoker, payload as JsonObject, ctx),
    "channels.command.disconnectDrive": (_payload, ctx) => disconnectDriveCommand(invoker, ctx),
  };
}
