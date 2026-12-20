// Shared invoker port and response helpers
import { ok, type Invoker, type LayerResponse, type RequestContext } from "@vf/shared";

// Internal single-pitch commands
import { approvePitchCommand } from "@vf/pitches/application/commands/src/approvePitch.command";
import { commentPitchCommand } from "@vf/pitches/application/commands/src/commentPitch.command";
import { rejectPitchCommand } from "@vf/pitches/application/commands/src/rejectPitch.command";

// Apply approve/reject/comment decisions independently and report per-id outcomes
export async function batchPitchesCommand(
  invoker: Invoker,
  input: { approve?: string[]; reject?: string[]; comments?: Record<string, string>; timestamp?: number },
  ctx: RequestContext,
): Promise<LayerResponse<Record<string, { ok: boolean; status?: string; error?: string }>>> {
  const results: Record<string, { ok: boolean; status?: string; error?: string }> = {};

  for (const id of input.approve ?? []) {
    const r = await approvePitchCommand(invoker, { id }, ctx);
    results[id] = r.ok ? { ok: true, status: "approved" } : { ok: false, error: r.error.message };
  }
  for (const id of input.reject ?? []) {
    const r = await rejectPitchCommand(invoker, { id }, ctx);
    results[id] = r.ok ? { ok: true, status: "rejected" } : { ok: false, error: r.error.message };
  }
  for (const [id, text] of Object.entries(input.comments ?? {})) {
    const r = await commentPitchCommand(invoker, { id, text, timestamp: 0 }, ctx);
    results[id] = r.ok ? { ok: true, status: "revising" } : { ok: false, error: r.error.message };
  }

  return ok(results);
}
