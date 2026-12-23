// Clients subject: mock/OpenRouter providers, models cache, factory, constants, and types
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  MAX_RESPONSE_BYTES,
  NETWORK_ERROR_CODES,
  OPENROUTER_BASE,
  TRUNCATED_REPLY_MESSAGE,
} from "@vf/providers/clients/src/consts/openrouter.consts";
import {
  MockChatProvider,
  MockImageProvider,
  MockSpeechProvider,
  MockVideoProvider,
} from "@vf/providers/clients/src/mock.provider";
import {
  ALLOWED_PARAM_KEYS,
  DEFAULT_CHAT_MAX_TOKENS,
  MAX_TOKENS_CAP,
  applyParams,
  validateParams,
  type ValidatedParamsResult,
} from "@vf/providers/clients/src/modelParams.helper";
import { assertProviderAllowed } from "@vf/providers/clients/src/modelPolicy.helper";
import { ModelsCache } from "@vf/providers/clients/src/models.cache";
import {
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
  OpenRouterVideoProvider,
  isPng,
  imageContentType,
} from "@vf/providers/clients/src/openrouter.provider";
import { createProviders } from "@vf/providers/clients/src/providers.factory";
import { getOpenRouterKeyInfo } from "@vf/providers/clients/src/openrouterKey.provider";
import type {
  OpenRouterKeyInfo,
  OpenRouterResilienceOptions,
} from "@vf/providers/clients/src/types/openrouter.types";
import type {
  ChatMessage,
  ChatProvider,
  ChatRequest,
  ChatTask,
  FetchLike,
  ImageProvider,
  ImageRequest,
  OpenRouterModel,
  OutputModality,
  ProviderBundle,
  ProviderResult,
  ProviderUsage,
  SpeechProvider,
  SpeechRequest,
  VideoJobState,
  VideoProvider,
  VideoRequest,
} from "@vf/providers/clients/src/types/providers.types";

export {
  TRUNCATED_REPLY_MESSAGE,
  ALLOWED_PARAM_KEYS,
  applyParams,
  assertProviderAllowed,
  createProviders,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_CHAT_MAX_TOKENS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  getOpenRouterKeyInfo,
  MAX_RESPONSE_BYTES,
  MAX_TOKENS_CAP,
  MockChatProvider,
  MockImageProvider,
  MockSpeechProvider,
  MockVideoProvider,
  ModelsCache,
  NETWORK_ERROR_CODES,
  OPENROUTER_BASE,
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
  OpenRouterVideoProvider,
  isPng,
  imageContentType,
  validateParams,
};
export type {
  ChatMessage,
  ChatProvider,
  ChatRequest,
  ChatTask,
  FetchLike,
  ImageProvider,
  ImageRequest,
  OpenRouterKeyInfo,
  OpenRouterModel,
  OpenRouterResilienceOptions,
  OutputModality,
  ProviderBundle,
  ProviderResult,
  ProviderUsage,
  SpeechProvider,
  SpeechRequest,
  VideoJobState,
  VideoProvider,
  VideoRequest,
  ValidatedParamsResult,
};
