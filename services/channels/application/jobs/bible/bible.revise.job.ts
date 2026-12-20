// Shared invoker port and response types
import { err, ok, type Invoker, type LayerResponse, type ModelStepConfig, type RequestContext } from "@vf/shared";

// Domain types
import type { ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Background job: revise existing bible with owner comment and save as ready (mark failed on error)
export async function runReviseBibleJob(
  invoker: Invoker,
  input: { id: string; text: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChannelDto>> {
  const fail = async <T>(res: LayerResponse<T>): Promise<LayerResponse<ChannelDto>> => {
    if (!res.ok) {
      await invoker.call("infrastructure", "channelRepo.markBibleFailed", {
        id: input.id,
        message: res.error.message,
      }, ctx);
      return res;
    }
    return res as object as LayerResponse<ChannelDto>;
  };

  const channel = await invoker.call<ChannelDto>("infrastructure", "channelRepo.get", { id: input.id }, ctx);
  if (!channel.ok) return fail(channel);
  // Duplicate delivery or replay: channel already left generating state
  if (channel.data.bibleStatus !== "generating") return ok(channel.data);
  if (!channel.data.bible) return fail(err("Conflict", "Channel has no bible to revise"));

  const setting = await invoker.call<ModelStepConfig>("infrastructure", "modelRepo.resolveStep", { channelId: input.id, step: "bible" }, ctx);
  if (!setting.ok) return fail(setting);

  const revised = await invoker.call<{ bible: ChannelBible }>("infrastructure", "ai.reviseBible", {
    currentBible: channel.data.bible,
    comment: input.text,
    setting: setting.data,
  }, ctx);
  if (!revised.ok) return fail(revised);

  const saved = await invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: revised.data.bible,
    comment: input.text,
    lastEditor: "workflow",
    mode: "job",
  }, ctx);
  if (!saved.ok) return fail(saved);
  return saved;
}
