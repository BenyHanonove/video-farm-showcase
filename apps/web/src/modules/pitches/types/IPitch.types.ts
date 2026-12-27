export const PITCH_STATUSES = [
  'generating',
  'pending_review',
  'revising',
  'approved',
  'rejected',
  'failed',
] as const

export type PitchStatus = (typeof PITCH_STATUSES)[number]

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
