// Shared invoker port, chat thread and response types
import type { ChatThreadDto, Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Get the chat thread of a pitch (read-only)
export async function getPitchChatQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChatThreadDto>> {
  return invoker.call<ChatThreadDto>("infrastructure", "pitchChat.get", input, ctx);
}
