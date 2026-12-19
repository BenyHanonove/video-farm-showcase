// Runtime layer handler and Lambda invoker
import { createLayerHandler, LambdaInvoker } from "@vf/runtime";

// Application use cases
import {
  approveBibleUseCase,
  createChannelUseCase,
  editBibleUseCase,
  generateBibleUseCase,
  getChannelModelsUseCase,
  getChannelUseCase,
  listChannelsUseCase,
  listModelsUseCase,
  reviseBibleUseCase,
  runGenerateBibleJob,
  runReviseBibleJob,
  setModelUseCase,
} from "@vf/channels/application/use-cases";

// Domain input types
import type { CreateChannelInput } from "@vf/channels/domain/channel";

// Shared invoker reused across warm invocations
const invoker = new LambdaInvoker();

// Composition root for vf-[dev-]channels-application
export const handler = createLayerHandler({
  "channels.command.create": (payload, ctx) =>
    createChannelUseCase(invoker, payload as CreateChannelInput, ctx),
  "channels.query.list": (_payload, ctx) => listChannelsUseCase(invoker, ctx),
  "channels.query.get": (payload, ctx) => getChannelUseCase(invoker, payload as { id: string }, ctx),
  "channels.command.generateBible": (payload, ctx) =>
    generateBibleUseCase(invoker, payload as { id: string; hint?: string }, ctx),
  "channels.command.reviseBible": (payload, ctx) =>
    reviseBibleUseCase(invoker, payload as { id: string; text: string; timestamp: number }, ctx),
  "channels.command.editBible": (payload, ctx) =>
    editBibleUseCase(invoker, payload as { id: string; bible: unknown; timestamp: number }, ctx),
  "channels.command.approveBible": (payload, ctx) =>
    approveBibleUseCase(invoker, payload as { id: string; timestamp: number }, ctx),
  "channels.command.setModel": (payload, ctx) =>
    setModelUseCase(invoker, payload as { channelId: string; step: string }, ctx),
  "channels.query.models": (payload, ctx) =>
    getChannelModelsUseCase(invoker, payload as { channelId: string }, ctx),
  "channels.query.listModels": (payload, ctx) =>
    listModelsUseCase(invoker, payload as { output?: string }, ctx),
  "channels.job.generateBible": (payload, ctx) =>
    runGenerateBibleJob(invoker, payload as { id: string; hint?: string }, ctx),
  "channels.job.reviseBible": (payload, ctx) =>
    runReviseBibleJob(invoker, payload as { id: string; text: string }, ctx),
});
