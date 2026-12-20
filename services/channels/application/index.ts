// Shared JSON value type
import type { JsonValue } from "@vf/shared";

// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application commands, jobs, and queries
import { approveBibleCommand } from "@vf/channels/application/commands/src/approveBible.command";
import { createChannelCommand } from "@vf/channels/application/commands/src/createChannel.command";
import { editBibleCommand } from "@vf/channels/application/commands/src/editBible.command";
import { generateBibleCommand } from "@vf/channels/application/commands/src/generateBible.command";
import { reviseBibleCommand } from "@vf/channels/application/commands/src/reviseBible.command";
import { setModelCommand } from "@vf/channels/application/commands/src/setModel.command";
import { runGenerateBibleJob } from "@vf/channels/application/jobs/src/generateBible.job";
import { runReviseBibleJob } from "@vf/channels/application/jobs/src/reviseBible.job";
import { getChannelModelsQuery } from "@vf/channels/application/queries/src/getChannelModels.query";
import { getChannelQuery } from "@vf/channels/application/queries/src/getChannel.query";
import { listChannelsQuery } from "@vf/channels/application/queries/src/listChannels.query";
import { listModelsQuery } from "@vf/channels/application/queries/src/listModels.query";

// Domain input types
import type { CreateChannelInput } from "@vf/channels/domain/channel.domain";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]channels-application
export const handler = createLayerHandler({
  "channels.command.create": (payload, ctx) =>
    createChannelCommand(invoker, payload as CreateChannelInput, ctx),
  "channels.query.list": (_payload, ctx) => listChannelsQuery(invoker, ctx),
  "channels.query.get": (payload, ctx) => getChannelQuery(invoker, payload as { id: string }, ctx),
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
  "channels.query.models": (payload, ctx) =>
    getChannelModelsQuery(invoker, payload as { channelId: string }, ctx),
  "channels.query.listModels": (payload, ctx) =>
    listModelsQuery(invoker, payload as { output?: string }, ctx),
  "channels.job.generateBible": (payload, ctx) =>
    runGenerateBibleJob(invoker, payload as { id: string; hint?: string }, ctx),
  "channels.job.reviseBible": (payload, ctx) =>
    runReviseBibleJob(invoker, payload as { id: string; text: string }, ctx),
});
