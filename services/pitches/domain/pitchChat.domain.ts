// Shared chat field type
import type { ChatFields } from "@vf/shared";

// Pitch type, limits and owner field rules
import {
  MAX_PRODUCTION_PROMPT_CHARS,
  MAX_SUMMARY_CHARS,
  type PitchDto,
  type PitchStatus,
} from "@vf/pitches/domain/pitch.domain";
import { UpdatePitchRequestSchema, type UpdatePitchRequest } from "@vf/pitches/domain/pitches.contract";

const { title, summary, productionPrompt, targetMinutes } = UpdatePitchRequestSchema.shape;

// Statuses with a finished text to talk about
const CHAT_STATUSES: readonly PitchStatus[] = ["pending_review", "revising", "approved", "rejected"];

export function canChatAboutPitch(status: PitchStatus): boolean {
  return CHAT_STATUSES.includes(status);
}

// The pitch fields the chat may change, with the same limits as the owner's own edits
export function pitchChatFields(pitch: PitchDto): ChatFields {
  return {
    title: {
      description: "the video title, 30-70 chars, specific and honest",
      current: pitch.title ?? "",
      parse: (value) => title.safeParse(value).data ?? null,
    },
    summary: {
      description: `what the video is about, for the owner, at most ${MAX_SUMMARY_CHARS} chars`,
      current: pitch.summary ?? "",
      parse: (value) => summary.safeParse(value).data ?? null,
    },
    productionPrompt: {
      description: `instructions for the writer of the script, at most ${MAX_PRODUCTION_PROMPT_CHARS} chars; they do not set the length`,
      current: pitch.productionPrompt ?? "",
      parse: (value) => productionPrompt.safeParse(value).data ?? null,
    },
    targetMinutes: {
      description: "the video length in minutes, a whole number from 1 to 30",
      current: pitch.targetMinutes === undefined ? "" : String(pitch.targetMinutes),
      parse: (value) => targetMinutes.safeParse(Number(value)).data?.toString() ?? null,
    },
  };
}

// Turn chat values into a pitch update; "" clears a field that was empty before
export function pitchChangesOf(values: Record<string, string>): Omit<UpdatePitchRequest, "timestamp"> {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => {
      if (value === "") return [name, null];
      return [name, name === "targetMinutes" ? Number(value) : value];
    }),
  );
}
