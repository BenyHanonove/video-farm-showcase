export type ChannelStatus = 'draft' | 'active' | 'paused' | 'archived'
export type ChannelStatusAction = 'pause' | 'resume' | 'archive' | 'unarchive'
export type BibleStatus = 'none' | 'generating' | 'ready' | 'approved' | 'failed'
export type ProviderName = 'mock' | 'openrouter'

export const MODEL_STEPS = [
  'bible',
  'pitch',
  'revision',
  'research',
  'script',
  'scenes',
  'imagePrompt',
  'metadata',
  'image',
  'thumbnail',
  'voice',
] as const

export type ModelStep = (typeof MODEL_STEPS)[number]

export interface IChannelBibleArtStyle {
  name: string
  description: string
  basePrompt: string
  negativePrompt: string
  palette: string[]
  aspectRatio: '16:9' | '9:16' | '1:1'
}

export interface IChannelBibleMotif {
  name: string
  description: string
  promptSnippet: string
}

export interface IChannelBibleNarrator {
  voiceId: string
  style: string
  pace: 'slow' | 'normal' | 'fast'
}

export interface IChannelBibleLength {
  minMinutes: number
  maxMinutes: number
}

export interface IChannelBible {
  niche: string
  angle: string
  audience: string
  tone: string
  artStyle: IChannelBibleArtStyle
  motifs: IChannelBibleMotif[]
  narrator: IChannelBibleNarrator
  hookPatterns: string[]
  titleRules: string[]
  thumbnailRules: string[]
  bannedTopics: string[]
  length: IChannelBibleLength
}

export interface IBibleRevision {
  n: number
  bible: IChannelBible
  comment?: string
  at: number
}

export interface IChannel {
  id: string
  name: string
  language: string
  nicheSeed: string
  status: ChannelStatus
  bibleStatus: BibleStatus
  bibleError?: string
  bible?: IChannelBible
  bibleRevisions?: IBibleRevision[]
  youtubeLinked: boolean
  defaultArtStyleId?: string
  createdAt: number
  timestamp: number
}

export interface ICreateChannelRequest {
  name: string
  nicheSeed: string
  language: string
}

// A null defaultArtStyleId clears it
export interface IUpdateChannelRequest {
  name?: string
  nicheSeed?: string
  defaultArtStyleId?: string | null
  timestamp: number
}

export interface IModelSetting {
  channelId?: string
  step: ModelStep
  provider: ProviderName
  model: string
  params: Record<string, unknown>
  fallbackModel?: string
  source?: 'channel' | 'user' | 'default'
  timestamp?: number
}

export interface ISetModelRequest {
  provider: ProviderName
  model: string
  params?: Record<string, unknown>
  fallbackModel?: string
}
