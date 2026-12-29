export const PITCH_STATUSES = [
  'generating',
  'pending_review',
  'revising',
  'approved',
  'rejected',
  'failed',
] as const

export type PitchStatus = (typeof PITCH_STATUSES)[number]

export type IVisuals = 'images' | 'mixed' | 'clips'

export interface IPitchBrief {
  hook: string
  story: string
  angle: string
  ending: string
}

export interface IPitchRevision {
  n: number
  title: string
  brief: IPitchBrief
  conceptThumbKey?: string
  comment?: string
  at: number
}

export interface IPitchFailure {
  step: string
  message: string
}

export interface IPitchResearch {
  origin: 'ai' | 'owner'
  notes: string
  facts: { claim: string; sourceUrl?: string }[]
}

// Fields an owner may write
export interface ICreatePitchRequest {
  title: string
  brief?: IPitchBrief
  summary?: string
  productionPrompt?: string
  targetMinutes?: number
  maxSecondsPerImage?: number
  research?: IPitchResearch
}

// null clears an optional field
export interface IUpdatePitchRequest {
  title?: string
  brief?: IPitchBrief
  summary?: string | null
  productionPrompt?: string | null
  targetMinutes?: number | null
  maxSecondsPerImage?: number | null
  research?: IPitchResearch | null
  timestamp: number
}

export interface IPitchThumbnailRequest {
  note?: string
  timestamp: number
}

export interface IPitch {
  id: string
  channelId: string
  status: PitchStatus
  revision: number
  title?: string
  brief?: IPitchBrief
  conceptThumbKey?: string
  conceptThumbUrl?: string
  revisions: IPitchRevision[]
  summary?: string
  productionPrompt?: string
  thumbText?: string
  source?: 'ai' | 'owner'
  targetMinutes?: number
  maxSecondsPerImage?: number
  research?: IPitchResearch
  topicKey?: string
  failure?: IPitchFailure
  createdAt: number
  timestamp: number
}

export interface IPitchListFilters {
  channelId?: string
  status?: PitchStatus
  limit?: number
  cursor?: string
}

export interface IGeneratePitchesRequest {
  count: number
  hint?: string
}

export interface IBatchPitchesRequest {
  approve?: string[]
  reject?: string[]
  comments?: Record<string, string>
  timestamp?: number
}

export interface IBatchPitchOutcome {
  id: string
  action: 'approve' | 'reject' | 'comment'
  ok: boolean
  status?: string
  error?: string
}
