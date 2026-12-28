// Models subject: capability enum, step mapping, user model table schemas, research, chat and prompt records
import {
  chatReply,
  filterChanges,
  isChatTurnRunning,
  parseChatTurn,
  planChatChange,
} from "@vf/shared/models/src/chat.helper";
import type { ChatField, ChatFields } from "@vf/shared/models/src/chat.helper";
import {
  CHAT_TURN_MS,
  ChatMessageDtoSchema,
  ChatMessageRecordSchema,
  ChatRequestSchema,
  ChatThreadDtoSchema,
  ChatTurnLockSchema,
  ChatTurnSchema,
  MAX_CHAT_CHARS,
  MAX_CHAT_TURNS,
} from "@vf/shared/models/src/chat.schema";
import type {
  ChatMessageDto,
  ChatMessageRecord,
  ChatThreadDto,
  ChatTurn,
  ChatTurnLock,
} from "@vf/shared/models/src/chat.schema";
import { PromptRecordSchema, PromptTableSchema } from "@vf/shared/models/src/prompts.schema";
import type { PromptRecord } from "@vf/shared/models/src/prompts.schema";
import { ResearchFactSchema, ResearchSchema } from "@vf/shared/models/src/research.schema";
import type { Research, ResearchFact } from "@vf/shared/models/src/research.schema";
import {
  capabilityForStep,
  MODEL_CAPABILITIES,
  ModelCapability,
} from "@vf/shared/models/src/consts/modelCapability.consts";
import { MAX_PROMPT_CHARS, PROMPT_KEYS } from "@vf/shared/models/src/consts/promptKeys.consts";
import type { PromptKey } from "@vf/shared/models/src/consts/promptKeys.consts";
import {
  ModelCapabilitySchema,
  ModelCatalogRecordSchema,
  ModelCatalogTableSchema,
  UserSettingsRecordSchema,
  UserSettingsTableSchema,
} from "@vf/shared/models/src/userModels.schema";
import type {
  ModelCatalogRecord,
  UserSettingsRecord,
} from "@vf/shared/models/src/userModels.schema";

export {
  capabilityForStep,
  CHAT_TURN_MS,
  ChatMessageDtoSchema,
  ChatMessageRecordSchema,
  chatReply,
  ChatRequestSchema,
  ChatThreadDtoSchema,
  ChatTurnLockSchema,
  ChatTurnSchema,
  filterChanges,
  isChatTurnRunning,
  MAX_CHAT_CHARS,
  MAX_CHAT_TURNS,
  MAX_PROMPT_CHARS,
  parseChatTurn,
  planChatChange,
  PROMPT_KEYS,
  PromptRecordSchema,
  PromptTableSchema,
  ResearchFactSchema,
  ResearchSchema,
  MODEL_CAPABILITIES,
  ModelCapability,
  ModelCapabilitySchema,
  ModelCatalogRecordSchema,
  ModelCatalogTableSchema,
  UserSettingsRecordSchema,
  UserSettingsTableSchema,
};
export type {
  ChatField,
  ChatFields,
  ChatMessageDto,
  ChatMessageRecord,
  ChatThreadDto,
  ChatTurn,
  ChatTurnLock,
  ModelCatalogRecord,
  PromptKey,
  PromptRecord,
  Research,
  ResearchFact,
  UserSettingsRecord,
};
