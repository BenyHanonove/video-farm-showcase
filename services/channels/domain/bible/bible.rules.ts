// Shared layer response helpers and DTO parser
import { err, ok, parseInputDto, type JsonValue, type LayerResponse } from "@vf/shared";

// Bible schema and types
import { ChannelBibleSchema } from "@vf/channels/domain/bible/bible.schema";
import type { BibleRevision, ChannelBible } from "@vf/channels/domain/bible/bible.types";

// Validate ChannelBibleDto structure per 04-data-and-events.md
export function validateBible(input: JsonValue | object): LayerResponse<ChannelBible> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return err("Validation", "Bible must be an object");
  }
  const parsed = parseInputDto(
    ChannelBibleSchema,
    input as Record<string, string | number | boolean | null | undefined | object>,
    "ChannelBible",
  );
  if (!parsed.ok) return parsed;
  if (JSON.stringify(parsed.data).length > 30_000) {
    return err("Validation", "Serialized bible exceeds maximum size of 30000 characters");
  }
  return ok(parsed.data);
}

// Append a bible revision and retain only the last 10 entries
export function appendBibleRevision(
  existing: BibleRevision[] | undefined,
  bible: ChannelBible,
  comment: string | undefined,
  at: number,
): BibleRevision[] {
  const list = existing ?? [];
  const nextN = list.length > 0 ? list[list.length - 1]!.n + 1 : 1;
  const entry: BibleRevision = comment ? { n: nextN, bible, comment, at } : { n: nextN, bible, at };
  return [...list, entry].slice(-10);
}
