import type { IPitch, PitchStatus } from '@pitches/types/IPitch.types'
import type { IStepState, IVideo } from '@production/types/IProduction.types'
import { formatDateTime } from '@shared/utils/formatters.util'

export type Stage = 'idea' | 'script' | 'building' | 'review' | 'publish' | 'published'
export type StageBucket = Stage | 'stopped'
export type NextAction = 'approveIdea' | 'approveScript' | 'review' | 'rerender' | 'publish' | 'retry'

export interface IWorkItem {
  key: string
  kind: 'idea' | 'video'
  id: string
  channelId: string
  title: string
  summary: string
  stage: Stage
  stopped: boolean
  nextAction: NextAction | null
  now: string
  updatedAt: number
}

interface IStageState {
  stage: Stage
  stopped: boolean
  nextAction: NextAction | null
  now: string
}

export const ACTION_LABELS: Record<NextAction, string> = {
  approveIdea: 'Review idea',
  approveScript: 'Review script',
  review: 'Review video',
  rerender: 'Rerender',
  publish: 'Publish',
  retry: 'Retry',
}

const SCRIPT_STEPS = new Set(['research', 'script'])

const STEP_LABELS: Record<string, string> = {
  research: 'Researching',
  script: 'Writing the script',
  planScenes: 'Planning scenes',
  assets: 'Creating images and voice',
  finalize: 'Finalizing',
  manifest: 'Preparing files',
  render: 'Rendering',
}

const IDEA_RULES: Record<PitchStatus, IStageState> = {
  generating: {
    stage: 'idea',
    stopped: false,
    nextAction: null,
    now: 'Writing the idea. Nothing for you to do.',
  },
  pending_review: {
    stage: 'idea',
    stopped: false,
    nextAction: 'approveIdea',
    now: 'Approve or reject this idea.',
  },
  revising: {
    stage: 'idea',
    stopped: false,
    nextAction: null,
    now: 'Revising the idea. Nothing for you to do.',
  },
  failed: {
    stage: 'idea',
    stopped: false,
    nextAction: 'approveIdea',
    now: 'Writing the idea failed.',
  },
  rejected: {
    stage: 'idea',
    stopped: true,
    nextAction: null,
    now: 'You rejected this idea.',
  },
  approved: {
    stage: 'script',
    stopped: false,
    nextAction: null,
    now: 'Starting the build. Nothing for you to do.',
  },
}

/** Human-readable label for a pipeline step key. */
export const stepLabel = (step: string): string =>
  Object.prototype.hasOwnProperty.call(STEP_LABELS, step) ? STEP_LABELS[step]! : 'Working'

/** Display title for a video, falling back to its idea title or creation date (never its id). */
export const videoTitle = (video: IVideo, pitch?: IPitch): string =>
  video.package?.title?.trim() ||
  pitch?.title?.trim() ||
  `Untitled video, ${formatDateTime(video.createdAt ?? video.timestamp)}`

const stageFromSteps = (steps: Record<string, IStepState> | undefined): Stage =>
  Object.keys(steps ?? {}).some((key) => !SCRIPT_STEPS.has(key)) ? 'building' : 'script'

const runningStepLabel = (steps: Record<string, IStepState> | undefined): string => {
  const running = Object.entries(steps ?? {})
    .filter(([, state]) => state.status === 'running')
    .sort((a, b) => b[1].startedAt - a[1].startedAt)[0]
  return stepLabel(running?.[0] ?? '')
}

const videoState = (video: IVideo): IStageState => {
  switch (video.status) {
    case 'queued':
      return {
        stage: stageFromSteps(video.steps),
        stopped: false,
        nextAction: null,
        now: 'Waiting to start. Nothing for you to do.',
      }
    case 'preparing':
    case 'changes_requested':
      return {
        stage: stageFromSteps(video.steps),
        stopped: false,
        nextAction: null,
        now: `${runningStepLabel(video.steps)}. Nothing for you to do.`,
      }
    case 'awaiting_script_approval':
      return {
        stage: 'script',
        stopped: false,
        nextAction: 'approveScript',
        now: 'Review and approve the script.',
      }
    case 'rendering':
      return {
        stage: 'building',
        stopped: false,
        nextAction: null,
        now: 'Rendering. Nothing for you to do.',
      }
    case 'archiving':
      return {
        stage: 'building',
        stopped: false,
        nextAction: null,
        now: 'Preparing files. Nothing for you to do.',
      }
    case 'awaiting_approval':
      return video.needsRender
        ? {
            stage: 'review',
            stopped: false,
            nextAction: 'rerender',
            now: 'The script changed. Rerender the video.',
          }
        : {
            stage: 'review',
            stopped: false,
            nextAction: 'review',
            now: 'Watch the video, then approve it or ask for changes.',
          }
    case 'approved':
      return {
        stage: 'publish',
        stopped: false,
        nextAction: 'publish',
        now: 'Upload it to YouTube, then paste the video id.',
      }
    case 'published':
      return {
        stage: 'published',
        stopped: false,
        nextAction: null,
        now: 'Published on YouTube.',
      }
    case 'failed': {
      const failedStep = video.failure?.step
      if (failedStep) {
        return {
          stage: SCRIPT_STEPS.has(failedStep) ? 'script' : 'building',
          stopped: true,
          nextAction: 'retry',
          now: `The build failed while ${stepLabel(failedStep).toLowerCase()}.`,
        }
      }
      return {
        stage: stageFromSteps(video.steps),
        stopped: true,
        nextAction: 'retry',
        now: 'The build failed.',
      }
    }
    case 'rejected':
      return {
        stage: video.package?.videoKey ? 'review' : 'script',
        stopped: true,
        nextAction: null,
        now: 'You rejected this video.',
      }
  }
}

/** Derive a dashboard work item from a video and its optional originating pitch. */
export const videoItem = (video: IVideo, pitch?: IPitch): IWorkItem => ({
  key: `video:${video.id}`,
  kind: 'video',
  id: video.id,
  channelId: video.channelId,
  title: videoTitle(video, pitch),
  summary: '',
  ...videoState(video),
  updatedAt: video.timestamp,
})

/** Derive a dashboard work item from a pitch. */
export const ideaItem = (pitch: IPitch): IWorkItem => ({
  key: `idea:${pitch.id}`,
  kind: 'idea',
  id: pitch.id,
  channelId: pitch.channelId,
  title: pitch.title?.trim() || 'Writing a new idea…',
  summary: pitch.brief?.hook ?? '',
  ...IDEA_RULES[pitch.status],
  updatedAt: pitch.timestamp,
})

/** Combine pitches and videos into unified work items (approved pitches with a video appear once as the video), newest updatedAt first. */
export const buildWorkItems = (pitches: IPitch[], videos: IVideo[]): IWorkItem[] => {
  const pitchById = new Map(pitches.map((p) => [p.id, p]))
  const videoPitchIds = new Set(videos.map((v) => v.pitchId))
  const items: IWorkItem[] = [
    ...pitches.filter((p) => !videoPitchIds.has(p.id)).map(ideaItem),
    ...videos.map((v) => videoItem(v, pitchById.get(v.pitchId))),
  ]
  return items.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Stage bucket for grouping work items, placing stopped items in `'stopped'`. */
export const bucketOf = (item: IWorkItem): StageBucket => (item.stopped ? 'stopped' : item.stage)
