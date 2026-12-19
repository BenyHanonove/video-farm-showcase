// Shared invoker port and response types
import { err, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain types shared between layers
import type {
  ChannelBible,
  ChannelDto,
  CreateChannelInput,
  ValidatedCreateChannel,
  ValidatedSetModel,
} from "@vf/channels/domain/channel";

// Validate create input in domain, then persist in infrastructure
export async function createChannelUseCase(
  invoker: Invoker,
  input: CreateChannelInput,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ValidatedCreateChannel>("domain", "channel.validateCreate", input, ctx);
  if (!validated.ok) return validated;
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.put", validated.data, ctx);
}

// List all channels owned by the authenticated caller
export async function listChannelsUseCase(
  invoker: Invoker,
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto[]>> {
  return invoker.call<ChannelDto[]>("infrastructure", "channelRepo.list", {}, ctx);
}

// Get a single channel by id
export async function getChannelUseCase(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  return invoker.call<ChannelDto>("infrastructure", "channelRepo.get", input, ctx);
}

// Transition channel to bibleStatus=generating and enqueue async generation job
export async function generateBibleUseCase(
  invoker: Invoker,
  input: { id: string; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const updated = await invoker.call<ChannelDto>("infrastructure", "channelRepo.setBibleGenerating", { id: input.id }, ctx);
  if (!updated.ok) return updated;

  const dispatched = await invoker.call("infrastructure", "jobs.dispatch", {
    op: "channels.job.generateBible",
    payload: input,
    ctx,
  }, ctx);
  if (!dispatched.ok) return dispatched;
  return updated;
}

// Transition channel to bibleStatus=generating and enqueue async revision job
export async function reviseBibleUseCase(
  invoker: Invoker,
  input: { id: string; text: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  if (!input.text || input.text.trim().length === 0) {
    return err("Validation", "Revision comment text is required");
  }
  const updated = await invoker.call<ChannelDto>(
    "infrastructure",
    "channelRepo.setBibleGenerating",
    { id: input.id, timestamp: input.timestamp },
    ctx,
  );
  if (!updated.ok) return updated;

  const dispatched = await invoker.call("infrastructure", "jobs.dispatch", {
    op: "channels.job.reviseBible",
    payload: input,
    ctx,
  }, ctx);
  if (!dispatched.ok) return dispatched;
  return updated;
}

// Background job: generate bible with configured model and save as ready
export async function runGenerateBibleJob(
  invoker: Invoker,
  input: { id: string; hint?: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const channel = await invoker.call<ChannelDto>("infrastructure", "channelRepo.get", { id: input.id }, ctx);
  if (!channel.ok) return channel;

  const setting = await invoker.call<ModelStepConfig>("infrastructure", "modelRepo.resolveStep", { channelId: input.id, step: "bible" }, ctx);
  if (!setting.ok) return setting;

  const generated = await invoker.call<{ bible: ChannelBible }>("infrastructure", "ai.generateBible", {
    channel: channel.data,
    hint: input.hint,
    setting: setting.data,
  }, ctx);
  if (!generated.ok) return generated;

  return invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: generated.data.bible,
    lastEditor: "workflow",
  }, ctx);
}

// Background job: revise existing bible with owner comment and save as ready
export async function runReviseBibleJob(
  invoker: Invoker,
  input: { id: string; text: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const channel = await invoker.call<ChannelDto>("infrastructure", "channelRepo.get", { id: input.id }, ctx);
  if (!channel.ok) return channel;
  if (!channel.data.bible) return err("Conflict", "Channel has no bible to revise");

  const setting = await invoker.call<ModelStepConfig>("infrastructure", "modelRepo.resolveStep", { channelId: input.id, step: "bible" }, ctx);
  if (!setting.ok) return setting;

  const revised = await invoker.call<{ bible: ChannelBible }>("infrastructure", "ai.reviseBible", {
    currentBible: channel.data.bible,
    comment: input.text,
    setting: setting.data,
  }, ctx);
  if (!revised.ok) return revised;

  return invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: revised.data.bible,
    comment: input.text,
    lastEditor: "workflow",
  }, ctx);
}

// Directly edit channel bible with domain validation and optimistic concurrency
export async function editBibleUseCase(
  invoker: Invoker,
  input: { id: string; bible: unknown; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const validated = await invoker.call<ChannelBible>("domain", "channel.validateBible", input.bible, ctx);
  if (!validated.ok) return validated;

  return invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: validated.data,
    timestamp: input.timestamp,
    lastEditor: "api",
  }, ctx);
}

// Approve a ready bible, activate channel, and publish channel.bible.approved
export async function approveBibleUseCase(
  invoker: Invoker,
  input: { id: string; timestamp: number },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const approved = await invoker.call<ChannelDto>("infrastructure", "channelRepo.approveBible", input, ctx);
  if (!approved.ok) return approved;

  await invoker.call("infrastructure", "events.publish", {
    detailType: "channel.bible.approved",
    detail: { channelId: input.id },
  }, ctx);

  return approved;
}

// Validate and save a per-channel model override
export async function setModelUseCase(
  invoker: Invoker,
  input: { channelId: string; step: string; provider?: unknown; model?: unknown; params?: unknown; fallbackModel?: unknown },
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  const validated = await invoker.call<ValidatedSetModel>("domain", "channel.validateSetModel", {
    step: input.step,
    body: input,
  }, ctx);
  if (!validated.ok) return validated;

  const valid = await invoker.call<{ valid: boolean }>("infrastructure", "modelRepo.isModelValid", {
    provider: validated.data.provider,
    model: validated.data.model,
  }, ctx);
  if (!valid.ok) return valid;
  if (!valid.data.valid) {
    return err("Validation", `Unknown model "${validated.data.model}" for provider "${validated.data.provider}"`);
  }

  return invoker.call("infrastructure", "modelRepo.put", {
    channelId: input.channelId,
    ...validated.data,
  }, ctx);
}

// Return effective model settings per step (override or SSM default)
export async function getChannelModelsUseCase(
  invoker: Invoker,
  input: { channelId: string },
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  return invoker.call("infrastructure", "modelRepo.listEffective", input, ctx);
}

// List available models filtered by output modality
export async function listModelsUseCase(
  invoker: Invoker,
  input: { output?: string },
  ctx: RequestContext,
): Promise<LayerResponse<unknown>> {
  return invoker.call("infrastructure", "ai.listModels", input, ctx);
}
