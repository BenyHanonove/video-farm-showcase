// Shared invoker port, chat thread and response types
import type { ChatThreadDto, Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Get the chat thread of a video (read-only)
export async function getVideoChatQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ChatThreadDto>> {
  return invoker.call<ChatThreadDto>("infrastructure", "videoChat.get", input, ctx);
}
