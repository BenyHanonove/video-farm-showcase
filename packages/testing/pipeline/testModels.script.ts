// Node built-ins for script entry detection
import { fileURLToPath } from "node:url";

// Shared logger and provider factory
import { EnvKey, logger } from "@vf/shared";
import { createProviders } from "@vf/providers";

// Manual opt-in probe for chat, image, and speech models (prints usage/cost)
async function main(): Promise<void> {
  const idx = process.argv.indexOf("--stage");
  const stage = idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : "dev";
  if (stage !== "dev") {
    throw new Error(`test:models only runs against --stage dev, got "${stage}"`);
  }

  const apiKey = process.env[EnvKey.OpenRouterApiKey];
  const providerName = apiKey ? "openrouter" : "mock";
  const providers = createProviders(providerName, apiKey);

  const chatModel = process.env[EnvKey.ChatModel] || (apiKey ? "openai/gpt-4o-mini" : "mock");
  const imageModel = process.env[EnvKey.ImageModel] || (apiKey ? "google/gemini-2.5-flash-image" : "mock");
  const speechModel = process.env[EnvKey.SpeechModel] || (apiKey ? "openai/tts-1" : "mock");

  process.stdout.write(`Running test:models with provider="${providerName}" (stage=${stage})\n`);

  const chatRes = await providers.chat.complete({
    model: chatModel,
    messages: [{ role: "user", content: 'Reply with JSON {"ok":true}' }],
    json: true,
  });
  process.stdout.write(`CHAT (${chatModel}): len=${chatRes.data.length} usd=${chatRes.usage.usd ?? "n/a"}\n`);

  const imgRes = await providers.image.generate({
    model: imageModel,
    prompt: "tiny minimalist blue square",
    size: "512x512",
  });
  process.stdout.write(`IMAGE (${imageModel}): bytes=${imgRes.data.length} usd=${imgRes.usage.usd ?? "n/a"}\n`);

  const ttsRes = await providers.speech.synthesize({
    model: speechModel,
    voice: "onyx",
    text: "Hello.",
  });
  process.stdout.write(`SPEECH (${speechModel}): bytes=${ttsRes.data.length} chars=${ttsRes.usage.chars ?? "n/a"}\n`);
}

// CLI entry point
const isMain = process.argv[1] && fileURLToPath(import.meta.url).endsWith(process.argv[1].replace(/^.*\//, ""));
if (isMain && process.argv[1]?.includes("testModels.script")) {
  void (async () => {
    try {
      await main();
    } catch (err: unknown) {
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    }
  })();
}
