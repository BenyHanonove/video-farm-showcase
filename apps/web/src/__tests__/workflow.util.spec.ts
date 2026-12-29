import { describe, expect, it } from 'vitest'
import type { IPitch } from '@pitches/types/IPitch.types'
import type { IStepState, IVideo, IVideoPackage } from '@production/types/IProduction.types'
import {
  ACTION_LABELS,
  bucketOf,
  buildWorkItems,
  ideaItem,
  stepLabel,
  videoItem,
  videoTitle,
  type NextAction,
  type Stage,
} from '@channels/utils/workflow.util'

const pitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  revisions: [],
  createdAt: 1_700_000_000_000,
  timestamp: 1_700_000_000_100,
  ...over,
})

const pkg = (over: Partial<IVideoPackage> = {}): IVideoPackage => ({
  title: 'Final',
  description: 'Desc',
  tags: [],
  thumbKey: 'thumb.png',
  thumbText: 'HOOK',
  ...over,
})

const step = (status: IStepState['status'] = 'done', startedAt = 10): IStepState => ({
  status,
  startedAt,
  attempts: 1,
  costUsd: 0.01,
})

const video = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p1',
  status: 'queued',
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  reviewComments: [],
  createdAt: 1_700_000_000_000,
  timestamp: 1_700_000_000_200,
  ...over,
})

interface StageRuleCase {
  label: string
  build: () => ReturnType<typeof ideaItem>
  stage: Stage
  stopped: boolean
  nextAction: NextAction | null
  now: string
}

const STAGE_CASES: StageRuleCase[] = [
  {
    label: 'pitch generating',
    build: () => ideaItem(pitch({ status: 'generating' })),
    stage: 'idea',
    stopped: false,
    nextAction: null,
    now: 'Writing the idea. Nothing for you to do.',
  },
  {
    label: 'pitch pending_review',
    build: () => ideaItem(pitch({ status: 'pending_review' })),
    stage: 'idea',
    stopped: false,
    nextAction: 'approveIdea',
    now: 'Approve or reject this idea.',
  },
  {
    label: 'pitch revising',
    build: () => ideaItem(pitch({ status: 'revising' })),
    stage: 'idea',
    stopped: false,
    nextAction: null,
    now: 'Revising the idea. Nothing for you to do.',
  },
  {
    label: 'pitch failed',
    build: () => ideaItem(pitch({ status: 'failed' })),
    stage: 'idea',
    stopped: false,
    nextAction: 'approveIdea',
    now: 'Writing the idea failed.',
  },
  {
    label: 'pitch rejected',
    build: () => ideaItem(pitch({ status: 'rejected' })),
    stage: 'idea',
    stopped: true,
    nextAction: null,
    now: 'You rejected this idea.',
  },
  {
    label: 'pitch approved without video',
    build: () => ideaItem(pitch({ status: 'approved' })),
    stage: 'script',
    stopped: false,
    nextAction: null,
    now: 'Starting the build. Nothing for you to do.',
  },
  {
    label: 'video queued in script',
    build: () => videoItem(video({ status: 'queued', steps: { research: step('done') } })),
    stage: 'script',
    stopped: false,
    nextAction: null,
    now: 'Waiting to start. Nothing for you to do.',
  },
  {
    label: 'video queued in building',
    build: () =>
      videoItem(video({ status: 'queued', steps: { research: step('done'), script: step('done'), planScenes: step('done') } })),
    stage: 'building',
    stopped: false,
    nextAction: null,
    now: 'Waiting to start. Nothing for you to do.',
  },
  {
    label: 'video preparing in script',
    build: () => videoItem(video({ status: 'preparing', steps: { research: step('done'), script: step('running') } })),
    stage: 'script',
    stopped: false,
    nextAction: null,
    now: 'Writing the script. Nothing for you to do.',
  },
  {
    label: 'video preparing in building',
    build: () => videoItem(video({ status: 'preparing', steps: { research: step('done'), assets: step('running') } })),
    stage: 'building',
    stopped: false,
    nextAction: null,
    now: 'Creating images and voice. Nothing for you to do.',
  },
  {
    label: 'video changes_requested in building',
    build: () =>
      videoItem(video({ status: 'changes_requested', steps: { script: step('done'), finalize: step('running') } })),
    stage: 'building',
    stopped: false,
    nextAction: null,
    now: 'Finalizing. Nothing for you to do.',
  },
  {
    label: 'video awaiting_script_approval',
    build: () => videoItem(video({ status: 'awaiting_script_approval' })),
    stage: 'script',
    stopped: false,
    nextAction: 'approveScript',
    now: 'Review and approve the script.',
  },
  {
    label: 'video rendering',
    build: () => videoItem(video({ status: 'rendering' })),
    stage: 'building',
    stopped: false,
    nextAction: null,
    now: 'Rendering. Nothing for you to do.',
  },
  {
    label: 'video archiving',
    build: () => videoItem(video({ status: 'archiving' })),
    stage: 'building',
    stopped: false,
    nextAction: null,
    now: 'Preparing files. Nothing for you to do.',
  },
  {
    label: 'video awaiting_approval',
    build: () => videoItem(video({ status: 'awaiting_approval', needsRender: false })),
    stage: 'review',
    stopped: false,
    nextAction: 'review',
    now: 'Watch the video, then approve it or ask for changes.',
  },
  {
    label: 'video awaiting_approval with needsRender',
    build: () => videoItem(video({ status: 'awaiting_approval', needsRender: true })),
    stage: 'review',
    stopped: false,
    nextAction: 'rerender',
    now: 'The script changed. Rerender the video.',
  },
  {
    label: 'video approved',
    build: () => videoItem(video({ status: 'approved' })),
    stage: 'publish',
    stopped: false,
    nextAction: 'publish',
    now: 'Upload it to YouTube, then paste the video id.',
  },
  {
    label: 'video published',
    build: () => videoItem(video({ status: 'published' })),
    stage: 'published',
    stopped: false,
    nextAction: null,
    now: 'Published on YouTube.',
  },
  {
    label: 'video failed at script step',
    build: () => videoItem(video({ status: 'failed', failure: { step: 'script', message: 'boom' } })),
    stage: 'script',
    stopped: true,
    nextAction: 'retry',
    now: 'The build failed while writing the script.',
  },
  {
    label: 'video failed at building step',
    build: () => videoItem(video({ status: 'failed', failure: { step: 'assets', message: 'boom' } })),
    stage: 'building',
    stopped: true,
    nextAction: 'retry',
    now: 'The build failed while creating images and voice.',
  },
  {
    label: 'video failed without failure object',
    build: () => videoItem(video({ status: 'failed', steps: { research: step('done'), planScenes: step('failed') } })),
    stage: 'building',
    stopped: true,
    nextAction: 'retry',
    now: 'The build failed.',
  },
  {
    label: 'video rejected without videoKey',
    build: () => videoItem(video({ status: 'rejected', package: pkg({ videoKey: undefined }) })),
    stage: 'script',
    stopped: true,
    nextAction: null,
    now: 'You rejected this video.',
  },
  {
    label: 'video rejected with videoKey',
    build: () => videoItem(video({ status: 'rejected', package: pkg({ videoKey: 'video.mp4' }) })),
    stage: 'review',
    stopped: true,
    nextAction: null,
    now: 'You rejected this video.',
  },
]

describe('workflow.util', () => {
  it.each(STAGE_CASES)('$label', ({ build, stage, stopped, nextAction, now }) => {
    const item = build()
    expect(item.stage).toBe(stage)
    expect(item.stopped).toBe(stopped)
    expect(item.nextAction).toBe(nextAction)
    expect(item.now).toBe(now)
  })

  it('never uses the id as a title', () => {
    const v = video({ id: '01MB15H6A20W7E929GA8J732A0', package: undefined })
    expect(videoTitle(v)).toMatch(/^Untitled video, /)
    expect(videoTitle(v, pitch({ title: 'Lost Keeper' }))).toBe('Lost Keeper')
    expect(videoTitle(video({ package: pkg({ title: 'Final' }) }), pitch({ title: 'Lost Keeper' }))).toBe('Final')
  })

  it('uses placeholder title and hook summary for ideaItem', () => {
    const untitled = ideaItem(pitch({ status: 'generating', title: undefined, brief: undefined }))
    expect(untitled.key).toBe('idea:p1')
    expect(untitled.kind).toBe('idea')
    expect(untitled.title).toBe('Writing a new idea…')
    expect(untitled.summary).toBe('')

    const withHook = ideaItem(
      pitch({
        title: 'Lost Keeper',
        brief: { hook: 'A keeper vanishes.', story: 's', angle: 'a', ending: 'e' },
      }),
    )
    expect(withHook.title).toBe('Lost Keeper')
    expect(withHook.summary).toBe('A keeper vanishes.')
  })

  it('maps step keys to human labels', () => {
    expect(stepLabel('research')).toBe('Researching')
    expect(stepLabel('script')).toBe('Writing the script')
    expect(stepLabel('planScenes')).toBe('Planning scenes')
    expect(stepLabel('assets')).toBe('Creating images and voice')
    expect(stepLabel('finalize')).toBe('Finalizing')
    expect(stepLabel('manifest')).toBe('Preparing files')
    expect(stepLabel('render')).toBe('Rendering')
    expect(stepLabel('somethingElse')).toBe('Working')
  })

  it('shows an approved idea once, as its video', () => {
    const items = buildWorkItems(
      [pitch({ id: 'p1', status: 'approved', title: 'Lost Keeper' })],
      [video({ id: 'v1', pitchId: 'p1', package: undefined })],
    )
    expect(items.map((i) => i.key)).toEqual(['video:v1'])
    expect(items[0]?.title).toBe('Lost Keeper')
  })

  it('sorts work items by newest updatedAt first', () => {
    const items = buildWorkItems(
      [
        pitch({ id: 'p1', status: 'pending_review', timestamp: 100 }),
        pitch({ id: 'p2', status: 'approved', timestamp: 300 }),
      ],
      [video({ id: 'v1', pitchId: 'p_other', timestamp: 200 })],
    )
    expect(items.map((i) => i.key)).toEqual(['idea:p2', 'video:v1', 'idea:p1'])
  })

  it('puts stopped items in the stopped bucket and active items in their stage bucket', () => {
    expect(bucketOf(videoItem(video({ status: 'failed', failure: { step: 'assets', message: 'x' } })))).toBe(
      'stopped',
    )
    expect(bucketOf(ideaItem(pitch({ status: 'rejected' })))).toBe('stopped')
    expect(bucketOf(videoItem(video({ status: 'awaiting_approval' })))).toBe('review')
  })

  it('exposes action labels for every NextAction', () => {
    expect(ACTION_LABELS).toEqual({
      approveIdea: 'Review idea',
      approveScript: 'Review script',
      review: 'Review video',
      rerender: 'Rerender',
      publish: 'Publish',
      retry: 'Retry',
    })
  })
})
