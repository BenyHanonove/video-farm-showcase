// External schema validation library
import { z } from "zod";

// Timestamp and id primitives
import { TimestampSchema, UlidSchema } from "@vf/shared/contracts/index";

// Longest stored message
export const MAX_CHAT_CHARS = 4000;

// Most owner messages in one pitch chat
export const MAX_CHAT_TURNS = 40;

// A turn still running after this time is stuck, and a new one may start
export const CHAT_TURN_MS = 5 * 60_000;

// One owner or AI chat message, optionally carrying a proposed field change
export const ChatMessageRecordSchema = z
  .object({
    role: z.enum(["owner", "ai"]),
    target: z.enum(["pitch", "script", "thumbnail", "video"]),
    text: z.string().max(MAX_CHAT_CHARS),
    proposal: z.record(z.string(), z.string()).optional(),
    before: z.record(z.string(), z.string()).optional(),
    // The AI turn failed; the text says so and the model never sees it
    failed: z.boolean().optional(),
    appliedAt: TimestampSchema.optional(),
    revertedAt: TimestampSchema.optional(),
    createdAt: TimestampSchema,
  })
  .strict();

// The running turn, stored on the item the chat is about; its id is the owner message being answered
export const ChatTurnLockSchema = z
  .object({ id: UlidSchema, startedAt: TimestampSchema, claimed: z.boolean().optional() })
  .strict();

// Public message, thread and request
export const ChatMessageDtoSchema = ChatMessageRecordSchema.extend({ id: UlidSchema }).strict();
export const ChatThreadDtoSchema = z.object({ items: z.array(ChatMessageDtoSchema), pending: z.boolean() }).strict();
export const ChatRequestSchema = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_CHARS) }).strict();

// What the model returns; a value that is not text or a number becomes null and is dropped later,
// and `changes` that is not an object counts as no changes, so that the paid reply is kept
export const ChatTurnSchema = z.object({
  reply: z.string().trim().min(1),
  changes: z
    .record(z.string(), z.union([z.string(), z.number().transform(String), z.null()]).catch(null))
    .nullish()
    .catch({})
    .transform((changes) => changes ?? {}),
});

export type ChatMessageRecord = z.infer<typeof ChatMessageRecordSchema>;
export type ChatMessageDto = z.infer<typeof ChatMessageDtoSchema>;
export type ChatThreadDto = z.infer<typeof ChatThreadDtoSchema>;
export type ChatTurnLock = z.infer<typeof ChatTurnLockSchema>;
export type ChatTurn = z.infer<typeof ChatTurnSchema>;
