// Shared provider name type
import type { ProviderName } from "@vf/shared";

// Concrete provider adapters and bundle interface
import { MockChatProvider, MockImageProvider, MockSpeechProvider, MockVideoProvider } from "@vf/providers/clients/src/mock.provider";
import {
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
  OpenRouterVideoProvider,
} from "@vf/providers/clients/src/openrouter.provider";
import type { FetchLike, ProviderBundle } from "@vf/providers/clients/src/types/providers.types";

// Select provider adapters strictly by the registry provider field (never by stage)
export function createProviders(
  provider: ProviderName,
  openRouterApiKey?: string,
  fetchFn?: FetchLike,
): ProviderBundle {
  if (provider === "mock") {
    return {
      chat: new MockChatProvider(),
      image: new MockImageProvider(),
      speech: new MockSpeechProvider(),
      video: new MockVideoProvider(),
    };
  }

  if (!openRouterApiKey) {
    throw new Error("OpenRouter API key is required (read it with resolveProviderKey)");
  }

  return {
    chat: new OpenRouterChatProvider(openRouterApiKey, fetchFn),
    image: new OpenRouterImageProvider(openRouterApiKey, fetchFn),
    speech: new OpenRouterSpeechProvider(openRouterApiKey, fetchFn),
    video: new OpenRouterVideoProvider(openRouterApiKey, fetchFn),
  };
}
