// Shared invoker port, ULID validator, and response helpers
import { err, isValidUlid, ok, type Invoker, type JsonValue, type LayerResponse, type RequestContext } from "@vf/shared";

// Internal single-pitch commands
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { commentPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.comment";
import { rejectPitchCommand } from "@vf/pitches/application/commands/pitch/pitch.reject";

const MAX_BATCH_ITEMS = 20;
const BATCH_DEADLINE_MS = 20_000;
const MAX_COMMENT_LENGTH = 2000;

export interface BatchPitchOutcome {
  id: string;
  action: "approve" | "reject" | "comment";
  ok: boolean;
  status?: string;
  error?: string;
}

interface BatchStep {
  id: string;
  action: "approve" | "reject" | "comment";
  text?: string;
}

// Validate a list of pitch ULIDs for approve or reject
function parseUlidList(raw: JsonValue | undefined, field: string): LayerResponse<string[]> {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) {
    return err("Validation", `${field} must be an array of valid pitch ids`);
  }
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !isValidUlid(item)) {
      return err("Validation", `${field} contains an invalid pitch id`);
    }
    ids.push(item);
  }
  return ok(ids);
}

// Validate comments map (ULID keys -> bounded strings 1..2000)
function parseCommentsMap(raw: JsonValue | undefined): LayerResponse<Array<{ id: string; text: string }>> {
  if (raw === undefined) return ok([]);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return err("Validation", "comments must be an object mapping pitch ids to comment text");
  }
  const entries: Array<{ id: string; text: string }> = [];
  for (const key of Object.keys(raw)) {
    if (!isValidUlid(key)) {
      return err("Validation", `comments contains an invalid pitch id "${key}"`);
    }
    const val = (raw as Record<string, JsonValue | undefined>)[key];
    if (typeof val !== "string") {
      return err("Validation", `Comment for "${key}" must be a string`);
    }
    const trimmed = val.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_COMMENT_LENGTH) {
      return err("Validation", `Comment for "${key}" must be 1 to ${MAX_COMMENT_LENGTH} characters`);
    }
    entries.push({ id: key, text: trimmed });
  }
  return ok(entries);
}

// Apply up to 20 validated approve/reject/comment decisions sequentially within a 20 s time budget
export async function batchPitchesCommand(
  invoker: Invoker,
  input: { approve?: JsonValue; reject?: JsonValue; comments?: JsonValue; timestamp?: number },
  ctx: RequestContext,
  now: () => number = () => Date.now(),
): Promise<LayerResponse<BatchPitchOutcome[]>> {
  const approveList = parseUlidList(input.approve, "approve");
  if (!approveList.ok) return approveList;

  const rejectList = parseUlidList(input.reject, "reject");
  if (!rejectList.ok) return rejectList;

  const commentList = parseCommentsMap(input.comments);
  if (!commentList.ok) return commentList;

  const steps: BatchStep[] = [
    ...approveList.data.map((id): BatchStep => ({ id, action: "approve" })),
    ...rejectList.data.map((id): BatchStep => ({ id, action: "reject" })),
    ...commentList.data.map(({ id, text }): BatchStep => ({ id, action: "comment", text })),
  ];

  if (steps.length === 0) {
    return err("Validation", "At least one approve, reject, or comment decision is required");
  }
  if (steps.length > MAX_BATCH_ITEMS) {
    return err("Validation", `Batch request may contain at most ${MAX_BATCH_ITEMS} items`);
  }

  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.id)) {
      return err("Validation", `Duplicate pitch id "${step.id}" in batch request`);
    }
    seen.add(step.id);
  }

  const startedAt = now();
  const outcomes: BatchPitchOutcome[] = [];

  for (const step of steps) {
    if (now() - startedAt >= BATCH_DEADLINE_MS) {
      outcomes.push({
        id: step.id,
        action: step.action,
        ok: false,
        error: "skipped: time budget exceeded",
      });
      continue;
    }

    if (step.action === "approve") {
      const r = await approvePitchCommand(invoker, { id: step.id }, ctx);
      outcomes.push(
        r.ok
          ? { id: step.id, action: "approve", ok: true, status: "approved" }
          : { id: step.id, action: "approve", ok: false, error: r.error.message },
      );
      continue;
    }

    if (step.action === "reject") {
      const r = await rejectPitchCommand(invoker, { id: step.id }, ctx);
      outcomes.push(
        r.ok
          ? { id: step.id, action: "reject", ok: true, status: "rejected" }
          : { id: step.id, action: "reject", ok: false, error: r.error.message },
      );
      continue;
    }

    const r = await commentPitchCommand(invoker, { id: step.id, text: step.text! }, ctx);
    outcomes.push(
      r.ok
        ? { id: step.id, action: "comment", ok: true, status: "revising" }
        : { id: step.id, action: "comment", ok: false, error: r.error.message },
    );
  }

  return ok(outcomes);
}
