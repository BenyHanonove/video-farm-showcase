// Shared invoker port and response types
import type { Invoker, LayerResponse, RequestContext } from "@vf/shared";

// Script contracts
import type { SaveScriptRequest, ScriptDto } from "@vf/production/domain/production.contract";

// Save the owner's edited scene list while the script waits for approval
export async function saveScriptCommand(
  invoker: Invoker,
  input: SaveScriptRequest & { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<ScriptDto>> {
  return invoker.call<ScriptDto>("infrastructure", "script.save", input, ctx);
}
