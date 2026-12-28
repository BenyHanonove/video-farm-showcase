// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Domain DTO type
import type { PromptDto } from "@vf/channels/domain/prompt/prompt.schema";

// List every editable prompt with the caller's text or the default (read-only)
export async function listPromptsQuery(invoker: Invoker, ctx: RequestContext): Promise<LayerResponse<PromptDto[]>> {
  return invoker.call<PromptDto[]>("infrastructure", "promptRead.list", {}, ctx);
}
