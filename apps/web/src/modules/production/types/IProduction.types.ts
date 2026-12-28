export const VIDEO_STATUSES = [
  'queued',
  'preparing',
  'awaiting_script_approval',
  'rendering',
  'archiving',
  'awaiting_approval',
  'approved',
  'published',
  'changes_requested',
  'rejected',
  'failed',
] as const

export type VideoStatus = (typeof VIDEO_STATUSES)[number]

export const ACTIVE_VIDEO_STATUSES = new Set<VideoStatus>([
  'queued',
  'preparing',
  'rendering',
  'archiving',
  'changes_requested',
])

// Statuses the archive route accepts
export const ARCHIVABLE_VIDEO_STATUSES = new Set<VideoStatus>([
  'awaiting_approval',
  'changes_requested',
  'approved',
  'published',
  'rejected',
])

// Statuses in which a chat proposal can be applied
export const CHANGEABLE_VIDEO_STATUSES = new Set<VideoStatus>(['awaiting_script_approval', 'awaiting_approval'])

export const RESUMABLE_STEPS = [
  'research',
  'script',
  'planScenes',
  'assets',
  'finalize',
  'manifest',
  'render',
] as const

export type ResumableStep = (typeof RESUMABLE_STEPS)[number]
export type ChangeScope = 'metadata' | 'thumbnail' | 'rebuild'

export interface ICostEntry {
  step: string
  provider: string
  model: string
  usd: number
  units: number
  key?: string
  estimated?: boolean
}

export interface IStepState {
  status: 'running' | 'done' | 'failed'
  startedAt: number
  finishedAt?: number
  attempts: number
  costUsd: number
}

export interface IVideoPackage {
  title: string
  description: string
  tags: string[]
  thumbKey: string
  thumbText: string
  // The chat note the current picture was drawn from
  thumbNote?: string
  videoKey?: string
  videoUrl?: string
  thumbUrl?: string
}

export interface IDriveArchive {
  fileId: string
  folderId: string
  webViewLink: string
}

export interface IReviewComment {
  at: number
  text: string
  scope: string
}

export interface IVideoFailure {
  step: string
  message: string
}

export interface IVideo {
  id: string
  channelId: string
  pitchId: string
  status: VideoStatus
  attempt?: number
  steps: Record<string, IStepState>
  scriptKey?: string
  scenesKey?: string
  manifestKey?: string
  sceneCount?: number
  durationSec?: number
  costEntries: ICostEntry[]
  totalCostUsd: number
  package?: IVideoPackage
  drive?: IDriveArchive
  reviewComments: IReviewComment[]
  youtubeVideoId?: string
  failure?: IVideoFailure
  // The script changed after the last render
  needsRender?: boolean
  createdAt: number
  timestamp: number
}

export interface IVideoListFilters {
  channelId?: string
  status?: VideoStatus
  limit?: number
  cursor?: string
}

export interface ICostsSummary {
  totalUsd: number
  byStep: Record<string, number>
  byModel: Record<string, number>
}

export interface IRenderFleetStatus {
  queueDepth: number
  running: number
  jobs: {
    queued: number
    running: number
  }
}

export interface IScriptScene {
  no: number
  chapter?: number
  speech: string
  overlayText: string
  visual: 'image' | 'video'
  // Absent on older builds, whose scripts cannot be edited
  picture?: string
  visualPrompt: string
  pause: boolean
  estSeconds: number
}

export interface IScript {
  videoId: string
  status: VideoStatus
  timestamp: number
  editable: boolean
  chapters: { title: string }[]
  scenes: IScriptScene[]
}

// `no` names the saved scene it changes; a new scene has none
export interface ISceneEdit {
  no?: number
  speech: string
  picture?: string
  overlayText?: string
  pause?: boolean
}

export interface IBuildStarted {
  started: true
}
