// Layer responses and JSON parsing
import { err, ok, type LayerResponse } from "@vf/shared/contracts/index";
import { parseModelJson, type JsonValue } from "@vf/shared/json/index";

// Chat records
import {
  CHAT_TURN_MS,
  ChatTurnSchema,
  MAX_CHAT_CHARS,
  type ChatMessageRecord,
  type ChatTurn,
  type ChatTurnLock,
} from "@vf/shared/models/src/chat.schema";

// A field the chat may change: what the model is told, the value now ("" when empty), and the cleaned new value or null
export interface ChatField {
  description: string;
  current: string;
  parse: (value: string) => string | null;
}
export type ChatFields = Record<string, ChatField>;

// Is a turn still running?
export function isChatTurnRunning(turn: ChatTurnLock | undefined, now: number): boolean {
  return turn !== undefined && turn.startedAt >= now - CHAT_TURN_MS;
}

// Read the model's reply
export function parseChatTurn(raw: string): LayerResponse<ChatTurn> {
  let json: JsonValue;
  try {
    json = parseModelJson(raw);
  } catch {
    return err("Upstream", "Model returned an invalid chat reply");
  }
  const turn = ChatTurnSchema.safeParse(json);
  return turn.success ? ok(turn.data) : err("Upstream", "Model returned an invalid chat reply");
}

// Keep allowed, valid and real changes with the values they replace; name the others in `dropped`
export function filterChanges(
  changes: ChatTurn["changes"],
  fields: ChatFields,
): { proposal: Record<string, string>; before: Record<string, string>; dropped: string[] } {
  const proposal: Record<string, string> = {};
  const before: Record<string, string> = {};
  const dropped: string[] = [];
  for (const [name, raw] of Object.entries(changes)) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    const value = field && raw !== null ? field.parse(raw) : null;
    if (!field || value === null) {
      dropped.push(name);
    } else if (value !== field.current) {
      proposal[name] = value;
      before[name] = field.current;
    }
  }
  return { proposal, before, dropped };
}

// The AI message to store: the reply, a note about dropped changes, and the proposal if any is left
export function chatReply(
  turn: ChatTurn,
  fields: ChatFields,
): Pick<ChatMessageRecord, "text" | "proposal" | "before"> {
  const { proposal, before, dropped } = filterChanges(turn.changes, fields);
  const names = dropped.slice(0, 5).map((name) => name.slice(0, 40)).join(", ");
  const more = dropped.length > 5 ? ` and ${dropped.length - 5} more` : "";
  const note = names ? `\n\nNot proposed, because it cannot be changed here or the value is not valid: ${names}${more}.` : "";
  const text = turn.reply.slice(0, MAX_CHAT_CHARS - note.length) + note;
  return Object.keys(proposal).length > 0 ? { text, proposal, before } : { text };
}

// Values to write for an apply or undo click. Fields that already have them are written again: an earlier try
// may have stopped halfway, and the write is what proves that this read was not stale
export function planChatChange(
  message: Pick<ChatMessageRecord, "proposal" | "before" | "appliedAt" | "revertedAt">,
  action: "apply" | "undo",
  fields: ChatFields,
): LayerResponse<Record<string, string>> {
  const { proposal, before } = message;
  if (!proposal || !before) return err("Conflict", "This message proposes no change");
  if (action === "apply" && message.appliedAt) return err("Conflict", "This change was already applied");
  if (action === "undo" && !message.appliedAt) return err("Conflict", "This change was not applied");
  if (action === "undo" && message.revertedAt) return err("Conflict", "This change was already undone");

  const [from, to] = action === "apply" ? [before, proposal] : [proposal, before];
  const known = Object.keys(to).every((name) => {
    const current = Object.hasOwn(fields, name) ? fields[name]?.current : undefined;
    return current !== undefined && (current === from[name] || current === to[name]);
  });
  return known ? ok(to) : err("Conflict", "The text changed after this proposal");
}
