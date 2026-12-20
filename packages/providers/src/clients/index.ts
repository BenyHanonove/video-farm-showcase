// Clients subject: mock/OpenRouter providers, models cache, factory, constants, and types
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  MAX_RESPONSE_BYTES,
  NETWORK_ERROR_CODES,
  OPENROUTER_BASE,
} from "@vf/providers/clients/src/consts/openrouter.consts";
import {
  MockChatProvider,
  MockImageProvider,
  MockSpeechProvider,
} from "@vf/providers/clients/src/mock.provider";
import { ModelsCache } from "@vf/providers/clients/src/models.cache";
import {
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
} from "@vf/providers/clients/src/openrouter.provider";
import { createProviders } from "@vf/providers/clients/src/providers.factory";
import type { OpenRouterResilienceOptions } from "@vf/providers/clients/src/types/openrouter.types";
import type {
  ChatMessage,
  ChatProvider,
  ChatRequest,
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
} from "@vf/providers/clients/src/types/providers.types";

export {
  createProviders,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  MAX_RESPONSE_BYTES,
  MockChatProvider,
  MockImageProvider,
  MockSpeechProvider,
  ModelsCache,
  NETWORK_ERROR_CODES,
  OPENROUTER_BASE,
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
};
export type {
  ChatMessage,
  ChatProvider,
  ChatRequest,
  FetchLike,
  ImageProvider,
  ImageRequest,
  OpenRouterModel,
  OpenRouterResilienceOptions,
  OutputModality,
  ProviderBundle,
  ProviderResult,
  ProviderUsage,
  SpeechProvider,
  SpeechRequest,
};
