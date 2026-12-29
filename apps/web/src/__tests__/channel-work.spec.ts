import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import ChannelDetailView from '@channels/views/ChannelDetailView.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import { channelProvider } from '@channels/providers/channel.provider'
import type { IChannel } from '@channels/types/IChannel.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import type { IPitch } from '@pitches/types/IPitch.types'
import { productionProvider } from '@production/providers/production.provider'
import type { IVideo } from '@production/types/IProduction.types'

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
const page = <T>(items: T[]) => ok({ items, nextCursor: undefined })

const makeChannel = (over: Partial<IChannel> = {}): IChannel => ({
  id: 'c1',
  name: 'History',
  language: 'en',
  nicheSeed: 'Ancient stories',
  status: 'active',
  bibleStatus: 'approved',
  youtubeLinked: false,
  createdAt: 1,
  timestamp: 5,
  ...over,
})

const makePitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  title: 'Idea One',
  brief: { hook: 'Hook one', story: 'S', angle: 'A', ending: 'E' },
  revisions: [],
  createdAt: 1,
  timestamp: 10,
  ...over,
})

const makeVideo = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p-video',
  status: 'awaiting_approval',
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  reviewComments: [],
  package: {
    title: 'Roman Concrete',
    description: 'D',
    tags: [],
    thumbKey: 'k',
    thumbText: 'T',
    videoKey: 'v',
  },
  createdAt: 1,
  timestamp: 20,
  ...over,
})

const createTestRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard/channels', name: 'channels-list', component: { template: '<div>Channels</div>' } },
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: ChannelDetailView },
      { path: '/dashboard/channels/:id/ideas/:pitchId', name: 'idea', component: { template: '<div>Idea</div>' } },
      { path: '/dashboard/channels/:id/videos/:videoId', name: 'video', component: { template: '<div>Video</div>' } },
      { path: '/dashboard/settings', name: 'settings', component: { template: '<div>Settings</div>' } },
    ],
  })

const mountChannel = async (
  initialPath = '/dashboard/channels/c1',
  opts: { channel?: IChannel; pitches?: IPitch[]; videos?: IVideo[] } = {},
) => {
  const router = createTestRouter()
  await router.push(initialPath)
  await router.isReady()

  vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(opts.channel ?? makeChannel()))
  vi.spyOn(channelProvider, 'listModels').mockResolvedValue(ok([]))
  vi.spyOn(pitchProvider, 'list').mockResolvedValue(page(opts.pitches ?? []))
  vi.spyOn(pitchProvider, 'getById').mockResolvedValue({ success: false, message: 'Not found', statusCode: 404, data: null })
  vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(page(opts.videos ?? []))

  const wrapper = mount(ChannelDetailView, {
    attachTo: document.body,
    global: {
      plugins: [createVuetify(), router],
      stubs: {
        PageHeader: {
          props: ['title', 'subtitle'],
          template: '<header><h1>{{ title }}</h1><slot name="actions" /></header>',
        },
        BibleEditorCard: true,
        ChannelModelsPanel: true,
        ChannelSettingsPanel: true,
        GeneratePitchesDialog: {
          props: ['modelValue', 'defaultChannelId'],
          template: '<div data-test="generate-dialog" :data-channel-id="defaultChannelId" />',
        },
        PitchCreateDialog: {
          props: ['modelValue', 'defaultChannelId'],
          template: '<div data-test="create-dialog" :data-channel-id="defaultChannelId" />',
        },
        VDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

describe('ChannelDetailView Videos tab', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('counts each stage and filters by it', async () => {
    const pitches = [
      makePitch({ id: 'p1', title: 'Idea Pending', status: 'pending_review', timestamp: 10 }),
      makePitch({ id: 'p2', title: 'Idea Rejected', status: 'rejected', timestamp: 9 }),
    ]
    const videos = [
      makeVideo({ id: 'v1', pitchId: 'pv1', status: 'awaiting_script_approval', package: undefined, timestamp: 12 }),
      makeVideo({ id: 'v2', pitchId: 'pv2', status: 'rendering', package: undefined, timestamp: 11 }),
      makeVideo({ id: 'v3', pitchId: 'pv3', status: 'awaiting_approval', timestamp: 15 }),
      makeVideo({ id: 'v4', pitchId: 'pv4', status: 'approved', timestamp: 14 }),
      makeVideo({ id: 'v5', pitchId: 'pv5', status: 'published', timestamp: 13 }),
    ]
    const { wrapper, router } = await mountChannel('/dashboard/channels/c1', { pitches, videos })

    expect(wrapper.find('[data-stage-chip="all"]').text()).toContain('7')
    expect(wrapper.find('[data-stage-chip="idea"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="script"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="building"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="review"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="publish"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="published"]').text()).toContain('1')
    expect(wrapper.find('[data-stage-chip="stopped"]').text()).toContain('1')

    await wrapper.find('[data-stage-chip="idea"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.stage).toBe('idea')
    expect(wrapper.text()).toContain('Idea Pending')
    expect(wrapper.text()).not.toContain('Idea Rejected')
    expect(wrapper.text()).not.toContain('Roman Concrete')
  })

  it('opens the video page from a row', async () => {
    const { wrapper, router } = await mountChannel('/dashboard/channels/c1', {
      videos: [makeVideo({ id: 'v42', package: { title: 'Roman Concrete', description: '', tags: [], thumbKey: '', thumbText: '', videoKey: 'k' } })],
    })

    const row = wrapper.find('[data-work-key="video:v42"]')
    expect(row.exists()).toBe(true)
    expect(row.text()).toContain('Roman Concrete')
    expect(row.text()).toContain('Review video')

    await row.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('video')
    expect(router.currentRoute.value.params).toEqual({ id: 'c1', videoId: 'v42' })
  })

  it('batch approves only selected ideas', async () => {
    const batch = vi.spyOn(pitchProvider, 'batch').mockResolvedValue(ok([{ id: 'p1', action: 'approve', ok: true }]))
    const { wrapper } = await mountChannel('/dashboard/channels/c1?stage=idea', {
      pitches: [
        makePitch({ id: 'p1', title: 'Keep Me', status: 'pending_review' }),
        makePitch({ id: 'p2', title: 'Skip Me', status: 'pending_review' }),
        makePitch({ id: 'p3', title: 'Still Writing', status: 'generating' }),
      ],
    })

    const row1 = wrapper.find('[data-work-key="idea:p1"]')
    const row2 = wrapper.find('[data-work-key="idea:p2"]')
    const row3 = wrapper.find('[data-work-key="idea:p3"]')

    expect(row1.find('input[type="checkbox"]').exists()).toBe(true)
    expect(row2.find('input[type="checkbox"]').exists()).toBe(true)
    expect(row3.find('input[type="checkbox"]').exists()).toBe(false)

    await row1.find('input[type="checkbox"]').setValue(true)
    await flushPromises()

    const approveBtn = wrapper.findAll('button').find((b) => b.text().includes('Approve'))
    expect(approveBtn).toBeDefined()
    await approveBtn!.trigger('click')
    await flushPromises()

    expect(batch).toHaveBeenCalledWith({ approve: ['p1'] })
  })

  it('points to setup while the bible is not approved', async () => {
    const { wrapper, router } = await mountChannel('/dashboard/channels/c1', {
      channel: makeChannel({ bibleStatus: 'ready' }),
    })

    expect(wrapper.text()).toContain('Next: finish the channel setup')
    expect(wrapper.findAll('button').find((b) => b.text().trim() === 'New ideas')).toBeUndefined()

    const setupBtn = wrapper.findAll('button').find((b) => /setup/i.test(b.text()))
    expect(setupBtn).toBeDefined()
    await setupBtn!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.tab).toBe('setup')
  })

  it('shows an error with Retry when loading fails', async () => {
    const router = createTestRouter()
    await router.push('/dashboard/channels/c1')
    await router.isReady()

    vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(makeChannel()))
    vi.spyOn(channelProvider, 'listModels').mockResolvedValue(ok([]))
    const listPitches = vi
      .spyOn(pitchProvider, 'list')
      .mockResolvedValueOnce({ success: false, message: 'Network down', statusCode: 500, data: null })
      .mockResolvedValueOnce(page([makePitch({ id: 'p9', title: 'Recovered Idea' })]))
    vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(page([]))

    const wrapper = mount(ChannelDetailView, {
      attachTo: document.body,
      global: {
        plugins: [createVuetify(), router],
        stubs: {
          PageHeader: { template: '<header><slot name="actions" /></header>' },
          BibleEditorCard: true,
          ChannelModelsPanel: true,
          ChannelSettingsPanel: true,
          GeneratePitchesDialog: true,
          PitchCreateDialog: true,
          VDialog: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Network down')
    const retryBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Retry')
    expect(retryBtn).toBeDefined()
    await retryBtn!.trigger('click')
    await flushPromises()

    expect(listPitches).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Recovered Idea')
  })

  it('renders tab accessibility attributes on stage chips', async () => {
    const { wrapper } = await mountChannel('/dashboard/channels/c1?stage=idea')
    const allChip = wrapper.find('[data-stage-chip="all"]')
    const ideaChip = wrapper.find('[data-stage-chip="idea"]')
    expect(allChip.attributes('role')).toBe('tab')
    expect(allChip.attributes('aria-selected')).toBe('false')
    expect(ideaChip.attributes('role')).toBe('tab')
    expect(ideaChip.attributes('aria-selected')).toBe('true')
  })

  it('shows a Not found card with link back to channels when channel id is unknown', async () => {
    const router = createTestRouter()
    await router.push('/dashboard/channels/missing-id')
    await router.isReady()

    // Preload a different channel so we verify stale selectedChannel is ignored
    ChannelsStore().selectedChannel = makeChannel({ id: 'c-other', name: 'Stale Channel' })
    vi.spyOn(channelProvider, 'getById').mockResolvedValue({
      success: false,
      message: 'Channel not found',
      statusCode: 404,
      data: null,
    })
    vi.spyOn(channelProvider, 'listModels').mockResolvedValue(ok([]))

    const wrapper = mount(ChannelDetailView, {
      attachTo: document.body,
      global: {
        plugins: [createVuetify(), router],
        stubs: {
          PageHeader: { props: ['title'], template: '<header><h1>{{ title }}</h1></header>' },
          BibleEditorCard: true,
          ChannelModelsPanel: true,
          ChannelSettingsPanel: true,
          GeneratePitchesDialog: true,
          PitchCreateDialog: true,
          VDialog: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Not found')
    expect(wrapper.text()).not.toContain('Stale Channel')
    const backLink = wrapper.find('a[href="/dashboard/channels"]')
    expect(backLink.exists()).toBe(true)
    expect(backLink.text()).toContain('Back to channels')
  })

  it('prunes selected ideas when they leave pending_review', async () => {
    const { wrapper } = await mountChannel('/dashboard/channels/c1?stage=idea', {
      pitches: [
        makePitch({ id: 'p1', title: 'Keep Me', status: 'pending_review' }),
        makePitch({ id: 'p2', title: 'Soon Approved', status: 'pending_review' }),
      ],
    })

    await wrapper.find('[data-work-key="idea:p1"] input[type="checkbox"]').setValue(true)
    await wrapper.find('[data-work-key="idea:p2"] input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(wrapper.text()).toContain('2 selected')

    // Simulate background poll updating p2 to approved
    const workStore = WorkStore()
    workStore.channelPitches = [
      makePitch({ id: 'p1', title: 'Keep Me', status: 'pending_review' }),
      makePitch({ id: 'p2', title: 'Soon Approved', status: 'approved' }),
    ]
    await flushPromises()
    expect(wrapper.text()).toContain('1 selected')
  })

  it('shows an error snackbar on partial batch failure', async () => {
    vi.spyOn(pitchProvider, 'batch').mockResolvedValue(
      ok([
        { id: 'p1', action: 'approve', ok: true },
        { id: 'p2', action: 'approve', ok: false, error: 'Conflict' },
      ]),
    )
    const { wrapper } = await mountChannel('/dashboard/channels/c1?stage=idea', {
      pitches: [
        makePitch({ id: 'p1', title: 'First', status: 'pending_review' }),
        makePitch({ id: 'p2', title: 'Second', status: 'pending_review' }),
      ],
    })

    await wrapper.find('[data-work-key="idea:p1"] input[type="checkbox"]').setValue(true)
    await wrapper.find('[data-work-key="idea:p2"] input[type="checkbox"]').setValue(true)
    await flushPromises()

    const approveBtn = wrapper.findAll('button').find((b) => b.text().includes('Approve'))
    await approveBtn!.trigger('click')
    await flushPromises()

    const snackbar = SnackbarStore()
    expect(snackbar.color).toBe('error')
    expect(snackbar.message).toContain('1 updated, 1 failed')
  })
})
