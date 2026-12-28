// Models subject: capability enum, step mapping, user model table schemas, research and chat records
import { ChatMessageRecordSchema } from "@vf/shared/models/src/chat.schema";
import type { ChatMessageRecord } from "@vf/shared/models/src/chat.schema";
import { ResearchFactSchema, ResearchSchema } from "@vf/shared/models/src/research.schema";
import type { Research, ResearchFact } from "@vf/shared/models/src/research.schema";
import {
  capabilityForStep,
  MODEL_CAPABILITIES,
  ModelCapability,
} from "@vf/shared/models/src/consts/modelCapability.consts";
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
  ChatMessageRecordSchema,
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
export type { ChatMessageRecord, ModelCatalogRecord, Research, ResearchFact, UserSettingsRecord };
