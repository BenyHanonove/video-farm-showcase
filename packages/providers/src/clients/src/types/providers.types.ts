// Shared strict JSON types (no unknown/any)
import type { JsonObject } from "@vf/shared/json/index";

// Shared fetch signature for injectable HTTP fixtures in unit tests
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

// Supported chat roles
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

// Recorded usage and cost facts returned by every provider call
export interface ProviderUsage {
  usd?: number;
  inputTokens?: number;
  outputTokens?: number;
  chars?: number;
  images?: number;
}

export interface ProviderResult<T> {
  data: T;
  usage: ProviderUsage;
  // The text reply hit max_tokens: it is billed but incomplete
  truncated?: boolean;
}

// Modality filters supported by GET /models
export type OutputModality = "text" | "image" | "speech" | "video";

export interface OpenRouterModel {
  id: string;
  name: string;
  pricing?: {
    prompt?: string;
    completion?: string;
    image?: string;
  };
  architecture?: {
    output_modalities?: string[];
  };
}

// Supported semantic tasks for deterministic mock routing and diagnostics
export type ChatTask =
  | "bible"
  | "bible-revision"
  | "pitch"
  | "pitch-revision"
  | "research"
  | "script"
  | "outline"
  | "chapter"
  | "review"
  | "scenes"
  | "metadata"
  | "chat";

// Provider adapter interfaces (no AWS imports anywhere in packages/providers)
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  json?: boolean;
  params?: JsonObject;
  fallbackModel?: string;
  task?: ChatTask;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  size: string;
  params?: JsonObject;
  fallbackModel?: string;
}

export interface SpeechRequest {
  model: string;
  voice: string;
  text: string;
  params?: JsonObject;
  fallbackModel?: string;
}

export interface ChatProvider {
  complete(req: ChatRequest): Promise<ProviderResult<string>>;
}

export interface ImageProvider {
  generate(req: ImageRequest): Promise<ProviderResult<Uint8Array>>;
}

export interface SpeechProvider {
  synthesize(req: SpeechRequest): Promise<ProviderResult<Uint8Array>>;
}

export interface VideoRequest {
  model: string;
  prompt: string;
  // Narration length the clip should cover
  minSeconds: number;
  // Same key and same request: the provider returns the first job instead of a second paid one
  requestKey: string;
}

export type VideoJobState =
  // unreachable: the poll itself failed, so the job's real state is unknown
  | { status: "running"; unreachable?: true }
  | { status: "failed"; message: string; usage: ProviderUsage }
  | { status: "completed"; clip: Uint8Array; usage: ProviderUsage };

// Clips are asynchronous jobs: submit once, then check until the job ends
export interface VideoProvider {
  // Rejects a model that cannot work from text alone, before anything is paid
  checkModel(model: string): Promise<void>;
  submit(req: VideoRequest): Promise<{ jobId: string }>;
  check(jobId: string): Promise<VideoJobState>;
}

export interface ProviderBundle {
  chat: ChatProvider;
  image: ImageProvider;
  speech: SpeechProvider;
  video: VideoProvider;
}
