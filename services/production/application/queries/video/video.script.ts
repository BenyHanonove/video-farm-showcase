// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Script contract
import type { ScriptDto } from "@vf/production/domain/production.contract";

// Get the script and scenes of one video (read-only)
export async function getVideoScriptQuery(
  invoker: Invoker,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ScriptDto>> {
  return invoker.call<ScriptDto>("infrastructure", "script.get", input, ctx);
}
