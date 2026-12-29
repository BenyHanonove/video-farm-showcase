import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import ChannelSetupTab from '@channels/components/ChannelSetupTab.vue'
import { channelProvider } from '@channels/providers/channel.provider'
import type { IChannel } from '@channels/types/IChannel.types'
import { WorkStore } from '@channels/composables/work.store'
import { artStyleProvider } from '@art-styles/providers/artStyle.provider'
import YoutubeCard from '@insights/components/YoutubeCard.vue'
import ChannelAnalyticsTab from '@insights/components/ChannelAnalyticsTab.vue'
import { insightsProvider } from '@insights/providers/insights.provider'
import type { IChannelMetric, IInsightsSummary } from '@insights/types/IInsights.types'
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

const makeChannel = (over: Partial<IChannel> = {}): IChannel => ({
  id: 'c1',
  name: 'History',
  language: 'en',
  nicheSeed: 'Ancient stories',
  status: 'active',
  bibleStatus: 'ready',
  youtubeLinked: false,
  createdAt: 1,
  timestamp: 5,
  ...over,
})

const makeVideo = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p1',
  status: 'published',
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
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div />' } },
      { path: '/dashboard/settings', name: 'settings', component: { template: '<div />' } },
    ],
  })

describe('Channel Setup and Analytics tabs', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('marks each setup section done or missing', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(
      ok([{ id: 's1', name: 'Ink', basePrompt: 'ink', createdAt: 1, timestamp: 1 }]),
    )
    const router = createTestRouter()
    await router.push('/dashboard/channels/c1?tab=setup')
    await router.isReady()

    const incomplete = mount(ChannelSetupTab, {
      props: {
        channel: makeChannel({
          bibleStatus: 'ready',
          defaultArtStyleId: undefined,
          youtubeLinked: false,
        }),
      },
      global: {
        plugins: [createVuetify(), router],
        stubs: {
          StatusChip: true,
          VDialog: { template: '<div><slot /></div>' },
        },
      },
    })
    await flushPromises()

    const sectionHeadings = incomplete
      .findAll('[data-testid^="setup-section-"] h3')
      .map((h) => h.text().trim())
    expect(sectionHeadings).toEqual([
      'Bible',
      'Art style',
      'Models',
      'YouTube',
      'Name, niche and archive',
    ])

    expect(incomplete.find('[data-testid="setup-chip-bible"]').text()).toBe('Missing')
    expect(incomplete.find('[data-testid="setup-chip-art-style"]').text()).toBe('Missing')
    expect(incomplete.find('[data-testid="setup-chip-models"]').text()).toBe('Optional')
    expect(incomplete.find('[data-testid="setup-chip-youtube"]').text()).toBe('Missing')

    const manageLink = incomplete.find('a[href="/dashboard/settings?tab=art-styles"]')
    expect(manageLink.exists()).toBe(true)
    expect(manageLink.text()).toContain('Manage art styles')

    // Complete channel shows Done for Bible, Art style, YouTube and keeps Optional for Models
    const complete = mount(ChannelSetupTab, {
      props: {
        channel: makeChannel({
          bibleStatus: 'approved',
          defaultArtStyleId: 's1',
          youtubeLinked: true,
        }),
      },
      global: {
        plugins: [createVuetify(), router],
        stubs: {
          StatusChip: true,
          VDialog: { template: '<div><slot /></div>' },
        },
      },
    })
    await flushPromises()

    expect(complete.find('[data-testid="setup-chip-bible"]').text()).toBe('Done')
    expect(complete.find('[data-testid="setup-chip-art-style"]').text()).toBe('Done')
    expect(complete.find('[data-testid="setup-chip-models"]').text()).toBe('Optional')
    expect(complete.find('[data-testid="setup-chip-youtube"]').text()).toBe('Done')
  })

  it('offers link or sync by YouTube state', async () => {
    const linkSpy = vi
      .spyOn(insightsProvider, 'linkYoutube')
      .mockResolvedValue(ok({ status: 'linked' }))
    const syncSpy = vi
      .spyOn(insightsProvider, 'syncYoutube')
      .mockResolvedValue(ok(null))
    const unlinkSpy = vi
      .spyOn(insightsProvider, 'unlinkYoutube')
      .mockResolvedValue(ok(null))
    vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(makeChannel({ youtubeLinked: true })))

    const unlinked = mount(YoutubeCard, {
      props: { channel: makeChannel({ youtubeLinked: false }) },
      global: { plugins: [createVuetify()] },
    })
    const unlinkedButtons = unlinked.findAll('button').map((b) => b.text().trim())
    expect(unlinkedButtons).toContain('Link YouTube')
    expect(unlinkedButtons).not.toContain('Sync Now')
    expect(unlinkedButtons).not.toContain('Unlink')

    await unlinked.findAll('button').find((b) => b.text().trim() === 'Link YouTube')!.trigger('click')
    await flushPromises()
    expect(linkSpy).toHaveBeenCalledWith('c1')

    const linked = mount(YoutubeCard, {
      props: { channel: makeChannel({ youtubeLinked: true }) },
      global: { plugins: [createVuetify()] },
    })
    const linkedButtons = linked.findAll('button').map((b) => b.text().trim())
    expect(linkedButtons).not.toContain('Link YouTube')
    expect(linkedButtons).toContain('Sync Now')
    expect(linkedButtons).toContain('Unlink')

    await linked.findAll('button').find((b) => b.text().trim() === 'Sync Now')!.trigger('click')
    await flushPromises()
    expect(syncSpy).toHaveBeenCalledWith('c1')

    await linked.findAll('button').find((b) => b.text().trim() === 'Unlink')!.trigger('click')
    await flushPromises()
    expect(unlinkSpy).toHaveBeenCalledWith('c1')
  })

  it("lists only this channel's videos by title", async () => {
    const metrics: IChannelMetric[] = [
      {
        channelId: 'c1',
        date: '2026-12-01',
        views: 1200,
        estimatedMinutesWatched: 340,
        subscribersGained: 15,
        subscribersLost: 2,
        impressions: 9000,
        impressionsCtr: 0.065,
        estimatedRevenueUsd: 12.5,
      },
    ]
    const summary: IInsightsSummary = {
      channels: {
        c1: { views: 1500, estimatedMinutesWatched: 400, netSubscribers: 13, estimatedRevenueUsd: 12.5 },
      },
      leaderboard: [
        { channelId: 'c1', videoId: 'v-by-id', views: 900, avgViewPercentage: 55, impressionsCtr: 0.07 },
        { channelId: 'c1', videoId: 'yt-abc123', views: 600, avgViewPercentage: 48, impressionsCtr: 0.05 },
        { channelId: 'c1', videoId: 'unknown-vid-999', views: 120, avgViewPercentage: 30, impressionsCtr: 0.04 },
        { channelId: 'c2', videoId: 'other-channel-vid', views: 9999, avgViewPercentage: 80, impressionsCtr: 0.1 },
      ],
    }

    const summarySpy = vi.spyOn(insightsProvider, 'getSummary').mockResolvedValue(ok(summary))
    vi.spyOn(insightsProvider, 'getChannelMetrics').mockResolvedValue(ok(metrics))

    const workStore = WorkStore()
    workStore.loadedChannelId = 'c1'
    workStore.channelVideos = [
      makeVideo({ id: 'v-by-id', package: { title: 'Roman Concrete', description: '', tags: [], thumbKey: '', thumbText: '' } }),
      makeVideo({
        id: 'v-internal-2',
        youtubeVideoId: 'yt-abc123',
        package: { title: 'Viking Navigation', description: '', tags: [], thumbKey: '', thumbText: '' },
      }),
    ]

    const wrapper = mount(ChannelAnalyticsTab, {
      props: { channel: makeChannel({ id: 'c1' }) },
      global: { plugins: [createVuetify()] },
    })
    await flushPromises()

    const text = wrapper.text()
    // Time window chips
    expect(text).toContain('7d')
    expect(text).toContain('28d')
    expect(text).toContain('90d')
    expect(text).toContain('365d')

    // Daily metrics table row
    expect(text).toContain('2026-12-01')

    // Leaderboard rows for c1 only, resolved by title or 'Untitled video', never raw ids
    expect(text).toContain('Roman Concrete')
    expect(text).toContain('Viking Navigation')
    expect(text).toContain('Untitled video')
    expect(text).not.toContain('v-by-id')
    expect(text).not.toContain('yt-abc123')
    expect(text).not.toContain('unknown-vid-999')
    expect(text).not.toContain('other-channel-vid')

    // Clicking 90d chip refreshes summary with 90
    const chip90 = wrapper.findAll('.v-chip').find((c) => c.text().trim() === '90d')
    expect(chip90).toBeTruthy()
    await chip90!.trigger('click')
    await flushPromises()
    expect(summarySpy).toHaveBeenCalledWith(90, undefined)
  })

  it('filters out daily metrics from a different channel and loads videos when loadedChannelId differs', async () => {
    const metrics: IChannelMetric[] = [
      {
        channelId: 'c1',
        date: '2026-12-01',
        views: 100,
        estimatedMinutesWatched: 10,
        subscribersGained: 1,
        subscribersLost: 0,
        impressions: 500,
        impressionsCtr: 0.05,
        estimatedRevenueUsd: 1,
      },
      {
        channelId: 'c2',
        date: '2026-11-11',
        views: 999,
        estimatedMinutesWatched: 99,
        subscribersGained: 9,
        subscribersLost: 0,
        impressions: 5000,
        impressionsCtr: 0.09,
        estimatedRevenueUsd: 9,
      },
    ]
    vi.spyOn(insightsProvider, 'getSummary').mockResolvedValue(ok({ channels: {}, leaderboard: [] }))
    vi.spyOn(insightsProvider, 'getChannelMetrics').mockResolvedValue(ok(metrics))

    const workStore = WorkStore()
    workStore.loadedChannelId = 'c2'
    const loadChannelSpy = vi.spyOn(workStore, 'loadChannel').mockResolvedValue(true)

    const wrapper = mount(ChannelAnalyticsTab, {
      props: { channel: makeChannel({ id: 'c1' }) },
      global: { plugins: [createVuetify()] },
    })
    await flushPromises()

    expect(loadChannelSpy).toHaveBeenCalledWith('c1')
    expect(wrapper.text()).toContain('2026-12-01')
    expect(wrapper.text()).not.toContain('2026-11-11')
  })
})
