// Shared invoker port and response types
import { err, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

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
