import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { h } from 'vue'
import VideoView from '@production/views/VideoView.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { ScriptStore } from '@production/composables/script.store'
import { productionProvider } from '@production/providers/production.provider'
import { chatProvider } from '@shared/providers/chat.provider'
import type { IChannel } from '@channels/types/IChannel.types'
import type { IPitch } from '@pitches/types/IPitch.types'
import type { IVideo, VideoStatus } from '@production/types/IProduction.types'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
vi.stubGlobal('visualViewport', new EventTarget())
enableAutoUnmount(afterEach)

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })

const makeChannel = (id = 'c1'): IChannel =>
  ({
    id,
    name: 'History Tales',
    status: 'active',
    createdAt: 1,
    timestamp: 1,
  }) as IChannel

const makePitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'approved',
  revision: 1,
  title: 'The Lost Fleet of 1715',
  summary: 'Summary',
  conceptThumbKey: 'thumb',
  revisions: [],
  createdAt: 1,
  timestamp: 2,
  ...over,
})

const makeVideo = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'vid-internal-999',
  channelId: 'c1',
  pitchId: 'p1',
  status: 'awaiting_approval',
  attempt: 1,
  steps: {
    research: { status: 'done', startedAt: 1, finishedAt: 2, attempts: 1, costUsd: 0.05 },
    render: { status: 'done', startedAt: 3, finishedAt: 4, attempts: 1, costUsd: 0.2 },
  },
  sceneCount: 12,
  durationSec: 185,
  costEntries: [],
  totalCostUsd: 0.25,
  reviewComments: [],
  package: {
    title: 'Rendered Title',
    description: 'Video description',
    tags: ['history', 'mystery'],
    thumbKey: 'k1',
    thumbText: 'LOST',
    videoKey: 'v1',
    videoUrl: 'https://cdn.example.com/video.mp4',
    thumbUrl: 'https://cdn.example.com/thumb.jpg',
  },
  drive: {
    fileId: 'f1',
    folderId: 'd1',
    webViewLink: 'https://drive.google.com/file/d/f1/view',
  },
  createdAt: 1_700_000_000_000,
  timestamp: 1_700_000_060_000,
  ...over,
})

const makeScript = (videoId = 'vid-internal-999', status: VideoStatus = 'awaiting_script_approval') => ({
  videoId,
  status,
  timestamp: 10,
  editable: true,
  chapters: [],
  scenes: [
    {
      no: 1,
      speech: 'Opening narration',
      overlayText: '',
      visual: 'image' as const,
      picture: 'Ocean waves',
      visualPrompt: 'Ocean waves',
      pause: false,
      estSeconds: 4,
    },
  ],
})

const createTestRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard/channels', name: 'channels-list', component: { template: '<div>Channels</div>' } },
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div>Channel</div>' } },
      { path: '/dashboard/channels/:id/videos/:videoId', name: 'video', component: VideoView },
      {
        path: '/dashboard/videos/:videoId',
        name: 'video-legacy',
        alias: '/dashboard/videos/:videoId/script',
        component: VideoView,
      },
    ],
  })

const mountAt = async (path: string) => {
  const router = createTestRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount({ render: () => h(RouterView) }, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: {
        StatusChip: true,
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

const buttons = () =>
  Array.from(document.body.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '')

const button = (text: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)

describe('VideoView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    ChannelsStore().channels = [makeChannel()]
    PitchesStore().pitches = [makePitch()]
    vi.spyOn(chatProvider, 'getThread').mockResolvedValue(ok({ items: [], pending: false }))
    vi.spyOn(productionProvider, 'getScript').mockResolvedValue(ok(makeScript()))
  })

  it.each<{
    status: VideoStatus
    over?: Partial<IVideo>
    present: string[]
    absent: string[]
    textPresent?: string[]
  }>([
    {
      status: 'awaiting_script_approval',
      over: { package: undefined },
      present: ['Approve', 'Save', 'Rewrite', 'Reject'],
      absent: ['Retry', 'Mark published'],
    },
    {
      status: 'awaiting_approval',
      present: ['Approve', 'Reject', 'Request changes', 'Archive to Drive', 'Chat'],
      absent: ['Retry', 'Mark published'],
    },
    {
      status: 'approved',
      present: ['Mark published', 'Archive to Drive', 'Chat'],
      absent: ['Approve', 'Reject', 'Retry'],
    },
    {
      status: 'published',
      over: { youtubeVideoId: 'dQw4w9WgXcQ' },
      present: ['Archive to Drive', 'Chat'],
      absent: ['Approve', 'Reject', 'Retry', 'Mark published'],
      textPresent: ['https://youtu.be/dQw4w9WgXcQ'],
    },
    {
      status: 'failed',
      over: { failure: { step: 'render', message: 'Worker crashed' } },
      present: ['Retry'],
      absent: ['Approve', 'Reject', 'Mark published', 'Archive to Drive', 'Chat'],
      textPresent: ['Worker crashed'],
    },
    {
      status: 'rejected',
      present: ['Archive to Drive', 'Chat'],
      absent: ['Approve', 'Reject', 'Retry', 'Mark published'],
    },
    {
      status: 'rendering',
      over: { package: undefined },
      present: [],
      absent: ['Approve', 'Reject', 'Retry', 'Mark published', 'Archive to Drive', 'Chat'],
      textPresent: ['Last update'],
    },
  ])('shows only the actions of the status: $status', async ({ status, over, present, absent, textPresent }) => {
    const shown = makeVideo({ status, ...over })
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(shown))
    vi.spyOn(productionProvider, 'getScript').mockResolvedValue(ok(makeScript(shown.id, status)))

    const { wrapper } = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    const btnTexts = buttons()

    for (const label of present) {
      expect(btnTexts.some((t) => t.includes(label))).toBe(true)
    }
    for (const label of absent) {
      expect(btnTexts.some((t) => t.includes(label))).toBe(false)
    }
    for (const text of textPresent ?? []) {
      expect(wrapper.text()).toContain(text)
    }
  })

  it('names a building video after its idea and keeps the id inside Details', async () => {
    const building = makeVideo({ status: 'preparing', package: undefined })
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(building))

    const { wrapper } = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    expect(wrapper.text()).toContain('The Lost Fleet of 1715')
    // Expanded by default with summarized metrics; ID is inside Details, never in the page title
    expect(wrapper.text()).toContain('$0.25 · 3:05 · 12 scenes · Attempt 1')
    expect(wrapper.text()).toContain('vid-internal-999')
    expect(wrapper.find('h1').text()).not.toContain('vid-internal-999')

    const detailsBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Details'),
    )
    expect(detailsBtn).toBeDefined()
    expect(detailsBtn!.getAttribute('aria-expanded')).toBe('true')
    detailsBtn!.click()
    await flushPromises()
    expect(detailsBtn!.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps unsaved script edits when the status changes', async () => {
    const waiting = makeVideo({ status: 'awaiting_script_approval', package: undefined })
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(waiting))
    const { wrapper } = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')

    const speech = new DOMWrapper(wrapper.find('textarea').element)
    await speech.setValue('My unsaved narration')
    expect(ScriptStore().dirty).toBe(true)

    // Status changes externally (e.g. from polling)
    const { ProductionStore } = await import('@production/composables/production.store')
    ProductionStore().selectedVideo = makeVideo({ status: 'preparing', package: undefined })
    await flushPromises()

    expect(wrapper.find('textarea').element.value).toBe('My unsaved narration')
  })

  it('marks published only with an 11-character id', async () => {
    const approved = makeVideo({ status: 'approved' })
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(approved))
    const mark = vi
      .spyOn(productionProvider, 'markPublished')
      .mockResolvedValue(ok(makeVideo({ status: 'published', youtubeVideoId: 'dQw4w9WgXcQ' })))

    const { wrapper } = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    const input = new DOMWrapper(wrapper.find('input[maxlength="11"]').element)

    await input.setValue('short')
    expect(button('Mark published')?.disabled).toBe(true)

    await input.setValue('dQw4w9WgXcQ')
    expect(button('Mark published')?.disabled).toBe(false)

    button('Mark published')!.click()
    await flushPromises()
    expect(mark).toHaveBeenCalledWith('vid-internal-999', 'dQw4w9WgXcQ', approved.timestamp)
  })

  it('asks for a rerender only on a video in review', async () => {
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(
      ok(makeVideo({ status: 'awaiting_approval', needsRender: true })),
    )
    const review = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    expect(review.wrapper.text()).toContain('Rerender')
    review.wrapper.unmount()

    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(
      ok(makeVideo({ status: 'failed', needsRender: true, failure: { step: 'render', message: 'Boom' } })),
    )
    const failed = await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    expect(failed.wrapper.text()).not.toContain('Rerender')
  })

  it('redirects an old script link to the video page', async () => {
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(makeVideo({ id: 'v42', channelId: 'c1' })))
    const { wrapper, router } = await mountAt('/dashboard/videos/v42/script')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('video')
    })
    await flushPromises()
    expect(router.currentRoute.value.params).toEqual({ id: 'c1', videoId: 'v42' })
    expect(wrapper.find('.stage-header').exists()).toBe(true)
    expect(wrapper.find('[data-testid="video-loading-progress"]').exists()).toBe(false)
  })

  it('says not found for an unknown id', async () => {
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue({
      success: false,
      message: 'Not found',
      statusCode: 404,
      data: null,
    })
    const { wrapper } = await mountAt('/dashboard/channels/c1/videos/unknown-id')
    expect(wrapper.text()).toContain('Not found')
  })

  it('says not found for an unknown legacy bookmark', async () => {
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue({
      success: false,
      message: 'Not found',
      statusCode: 404,
      data: null,
    })
    const { wrapper } = await mountAt('/dashboard/videos/unknown-id/script')
    expect(wrapper.text()).toContain('Not found')
    expect(wrapper.text()).not.toContain('Back to channels')
  })

  it('offers Download Thumbnail in the More actions menu when thumbUrl is present', async () => {
    const review = makeVideo({
      status: 'awaiting_approval',
      package: {
        title: 'Rendered Title',
        description: 'Video description',
        tags: ['history'],
        thumbKey: 'k1',
        thumbText: 'LOST',
        thumbUrl: 'https://cdn.example.com/thumb.jpg',
      },
      drive: undefined,
    })
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(review))

    await mountAt('/dashboard/channels/c1/videos/vid-internal-999')
    const trigger = document.body.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')
    expect(trigger).not.toBeNull()
    trigger!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()

    const link = Array.from(document.body.querySelectorAll('a')).find((a) =>
      a.textContent?.includes('Download Thumbnail'),
    )
    expect(link).toBeDefined()
    expect(link!.getAttribute('href')).toBe('https://cdn.example.com/thumb.jpg')
    expect(link!.hasAttribute('download')).toBe(true)
  })
})
