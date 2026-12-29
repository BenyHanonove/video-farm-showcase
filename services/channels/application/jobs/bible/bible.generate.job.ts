// Shared invoker port and response types
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Domain types
import type { BibleStep, ChannelBible } from "@vf/channels/domain/bible/bible.types";
import type { ChannelDto } from "@vf/channels/domain/channel/channel.types";

// Background job: generate bible with configured model and save as ready (mark failed on error)
export async function runGenerateBibleJob(
  invoker: Invoker,
  input: { id: string; hint?: string },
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

  const resolved = await invoker.call<BibleStep>("infrastructure", "aiRead.resolveStep", { channelId: input.id, promptKey: "bible" }, ctx);
  if (!resolved.ok) return fail(resolved);

  const generated = await invoker.call<{ bible: ChannelBible }>("infrastructure", "ai.generateBible", {
    channel: channel.data,
    hint: input.hint,
    setting: resolved.data.setting,
    instructions: resolved.data.instructions,
  }, ctx);
  if (!generated.ok) return fail(generated);

  const saved = await invoker.call<ChannelDto>("infrastructure", "channelRepo.saveBible", {
    id: input.id,
    bible: generated.data.bible,
    lastEditor: "workflow",
    mode: "job",
  }, ctx);
  if (!saved.ok) return fail(saved);
  return saved;
}
