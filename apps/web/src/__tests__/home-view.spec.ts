import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import HomeView from '@channels/views/HomeView.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SettingsStore } from '@settings/composables/settings.store'
import { ProductionStore } from '@production/composables/production.store'
import { InsightsStore } from '@insights/composables/insights.store'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import { productionProvider } from '@production/providers/production.provider'
import { useAppInitialization } from '@shared/composables/app-init.service'
import { channelProvider } from '@channels/providers/channel.provider'
import type { IChannel } from '@channels/types/IChannel.types'
import type { IPitch } from '@pitches/types/IPitch.types'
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
const fail = (message = 'Server error') => ({ success: false, message, statusCode: 500, data: null })

const makeChannel = (over: Partial<IChannel> = {}): IChannel => ({
  id: 'ch-1',
  name: 'History Vault',
  nicheSeed: 'Ancient empires',
  language: 'en',
  status: 'active',
  bibleStatus: 'ready',
  youtubeLinked: false,
  createdAt: 1,
  timestamp: 1,
  ...over,
})

const makePitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p-1',
  channelId: 'ch-1',
  status: 'pending_review',
  revision: 1,
  title: 'The Lost Library',
  summary: 'Why Alexandria vanished',
  conceptThumbKey: '',
  revisions: [],
  createdAt: 1,
  timestamp: 1,
  ...over,
})

const makeVideo = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v-1',
  channelId: 'ch-1',
  pitchId: 'p-1',
  status: 'rendering',
  steps: {},
  costEntries: [],
  totalCostUsd: 0.4,
  reviewComments: [],
  package: {
    title: 'Bronze Age Collapse',
    description: 'D',
    tags: [],
    thumbKey: '',
    thumbText: '',
    videoKey: '',
  },
  createdAt: 1,
  timestamp: 1,
  ...over,
})

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard', name: 'dashboard-home', component: HomeView },
      { path: '/dashboard/settings', name: 'settings', component: { template: '<div />' } },
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div />' } },
      { path: '/dashboard/channels/:id/ideas/:pitchId', name: 'idea', component: { template: '<div />' } },
      { path: '/dashboard/channels/:id/videos/:videoId', name: 'video', component: { template: '<div />' } },
    ],
  })

const mountHome = async () => {
  const router = makeRouter()
  await router.push({ name: 'dashboard-home' })
  await router.isReady()

  const wrapper = mount(HomeView, {
    attachTo: document.body,
    global: {
      plugins: [createVuetify(), router],
      stubs: {
        VDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
        PageHeader: { props: ['title', 'subtitle'], template: '<div><h1>{{ title }}</h1><slot name="actions" /></div>' },
        EmptyState: { props: ['title', 'subtitle'], template: '<div><h2>{{ title }}</h2><slot /></div>' },
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

const mockEmptyQueries = () => {
  vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))
  vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('HomeView', () => {
  it('lists setup steps and waiting items with channel names', async () => {
    const channelsStore = ChannelsStore()
    channelsStore.channels = [
      makeChannel({ id: 'ch-1', name: 'History Vault', bibleStatus: 'ready' }),
      makeChannel({ id: 'ch-2', name: 'Space Tales', bibleStatus: 'approved' }),
    ]

    const settingsStore = SettingsStore()
    settingsStore.keyStatus = { configured: false }

    const productionStore = ProductionStore()
    productionStore.costs = { totalUsd: 1.25, byStep: {}, byModel: {} }

    const insightsStore = InsightsStore()
    insightsStore.summary = {
      channels: {
        'ch-1': { views: 1234, estimatedMinutesWatched: 600, netSubscribers: 5, estimatedRevenueUsd: 2 },
      },
      leaderboard: [],
    }

    vi.spyOn(pitchProvider, 'list').mockImplementation(async (filters) => {
      if (filters?.status === 'pending_review') {
        return ok({ items: [makePitch({ id: 'p-1', channelId: 'ch-2', title: 'Mars Water' })] })
      }
      return ok({ items: [] })
    })
    vi.spyOn(productionProvider, 'listVideos').mockImplementation(async (filters) => {
      if (filters?.status === 'rendering') {
        return ok({ items: [makeVideo({ id: 'v-1', channelId: 'ch-1' })] })
      }
      return ok({ items: [] })
    })

    const { wrapper } = await mountHome()
    const text = wrapper.text()

    expect(text).toContain('Waiting for you (3)')
    expect(text).toContain('Add your OpenRouter key')
    expect(text).toContain('Approve the channel bible')
    expect(text).toContain('History Vault')
    expect(text).toContain('Mars Water')
    expect(text).toContain('Space Tales')
    expect(text).not.toContain('ch-1')
    expect(text).not.toContain('ch-2')

    expect(text).toContain('In progress (1)')
    expect(text).toContain('Bronze Age Collapse')

    expect(text).toContain('Spend: $1.25')
    expect(text).toContain('Views (28 days): 1,234')

    const spendLink = wrapper.find('a[href="/dashboard/settings?tab=usage"]')
    expect(spendLink.exists()).toBe(true)
  })

  it('does not claim nothing is waiting when loading failed', async () => {
    const channelsStore = ChannelsStore()
    channelsStore.channels = [makeChannel({ id: 'ch-1', name: 'History Vault', bibleStatus: 'approved' })]

    const settingsStore = SettingsStore()
    settingsStore.keyStatus = { configured: true, usageUsd: 0, limitUsd: null, remainingUsd: null }

    const listVideos = vi.spyOn(productionProvider, 'listVideos').mockImplementation(async (filters) => {
      if (filters?.status === 'awaiting_approval') return fail('Network down')
      return ok({ items: [] })
    })
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))

    const { wrapper } = await mountHome()
    const text = wrapper.text()

    expect(text).not.toContain('Nothing is waiting')
    expect(text).not.toContain('Nothing in progress right now.')
    expect(text).toContain('Network down')

    const retryBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Retry')
    expect(retryBtn).toBeDefined()

    listVideos.mockResolvedValue(ok({ items: [] }))
    await retryBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Nothing is waiting for you.')
    expect(wrapper.text()).toContain('Nothing in progress right now.')
  })

  it('shows channel fetch error with Retry instead of empty state', async () => {
    const channelsStore = ChannelsStore()
    channelsStore.channels = []
    channelsStore.error = 'Channels unavailable'
    const listVideos = vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))
    const listPitches = vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    vi.spyOn(channelProvider, 'list').mockResolvedValue(ok([makeChannel({ id: 'ch-1', name: 'History Vault' })]))

    const { wrapper } = await mountHome()
    const text = wrapper.text()

    expect(text).not.toContain('Create your first channel')
    expect(text).toContain('Channels unavailable')
    expect(listVideos).not.toHaveBeenCalled()
    expect(listPitches).not.toHaveBeenCalled()

    const retryBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Retry')
    expect(retryBtn).toBeDefined()
    await retryBtn!.trigger('click')
    await flushPromises()

    expect(listVideos).toHaveBeenCalled()
    expect(wrapper.text()).toContain('Home')
  })

  it('skips loadHome when there are no channels or channels are still initializing', async () => {
    const listVideos = vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))
    const listPitches = vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    const appInit = useAppInitialization()
    appInit.initializing.value = true

    const channelsStore = ChannelsStore()
    channelsStore.channels = []

    const { wrapper } = await mountHome()
    expect(listVideos).not.toHaveBeenCalled()
    expect(listPitches).not.toHaveBeenCalled()

    appInit.initializing.value = false
    await flushPromises()

    expect(wrapper.text()).toContain('Create your first channel')
    expect(listVideos).not.toHaveBeenCalled()
    expect(listPitches).not.toHaveBeenCalled()
  })

  it('shows one step when there are no channels', async () => {
    mockEmptyQueries()
    const channelsStore = ChannelsStore()
    channelsStore.channels = []

    const { wrapper } = await mountHome()
    const text = wrapper.text()

    expect(text).toContain('Create your first channel')
    expect(text).not.toContain('Waiting for you')
    expect(text).not.toContain('In progress')
    expect(text).not.toContain('Spend:')
  })
})
