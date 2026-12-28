// Shared invoker port, prompt key and response types
import type { Invoker, LayerResponse, PromptKey, RequestContext } from "@vf/shared";

// Domain types
import type { PromptDto } from "@vf/channels/domain/prompt/prompt.schema";

// Return one prompt to its default
export async function resetPromptCommand(
  invoker: Invoker,
  input: { key: PromptKey },
  ctx: RequestContext,
): Promise<LayerResponse<PromptDto>> {
  return invoker.call<PromptDto>("infrastructure", "promptRepo.reset", input, ctx);
}
