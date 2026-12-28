// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain types
import type { PromptDto, SavePromptInput } from "@vf/channels/domain/prompt/prompt.schema";

// Store the caller's own instructions for one prompt
export async function savePromptCommand(
  invoker: Invoker,
  input: SavePromptInput,
  ctx: RequestContext,
): Promise<LayerResponse<PromptDto>> {
  return invoker.call<PromptDto>("infrastructure", "promptRepo.save", input, ctx);
}
