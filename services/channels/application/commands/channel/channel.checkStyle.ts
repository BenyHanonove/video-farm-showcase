// Shared invoker port, response helpers and types
import { err, ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// A channel may only use one of the caller's own art styles
export async function checkArtStyle(invoker: Invoker, id: string, ctx: RequestContext): Promise<LayerResponse<null>> {
  const style = await invoker.call("infrastructure", "styleRead.get", { id }, ctx);
  if (style.ok) return ok(null);
  // A plain NotFound would read as a missing channel
  return style.error.type === "NotFound" ? err("Validation", "Art style not found") : style;
}
