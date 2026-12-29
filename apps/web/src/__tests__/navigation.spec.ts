import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VApp } from 'vuetify/components'
import AppLayout from '@shared/components/layout/AppLayout.vue'
import ChannelsListView from '@channels/views/ChannelsListView.vue'
import SettingsView from '@settings/views/SettingsView.vue'
import { AuthStore } from '@auth/composables/auth.store'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SettingsStore } from '@settings/composables/settings.store'
import { DriveStore } from '@settings/composables/drive.store'
import { channelProvider } from '@channels/providers/channel.provider'
import { settingsProvider } from '@settings/providers/settings.provider'
import { driveReturnGuard } from '@settings/utils/driveReturn.util'
import { useAppInitialization } from '@shared/composables/app-init.service'
import type { IChannel } from '@channels/types/IChannel.types'
import router from '@router'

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

const makeVuetify = () => createVuetify()

const stubShared = {
  PageHeader: {
    props: ['title', 'subtitle'],
    template: '<div data-test="page-header"><h1>{{ title }}</h1><slot name="actions" /></div>',
  },
  EmptyState: {
    props: ['title', 'subtitle', 'icon'],
    template: '<div data-test="empty-state">{{ title }}<slot /></div>',
  },
  StatusChip: {
    props: ['status'],
    template: '<span data-test="status-chip">{{ status }}</span>',
  },
  MetricCard: {
    props: ['title', 'value', 'subtitle', 'badge', 'icon', 'color'],
    template: '<div data-test="metric-card">{{ title }}: {{ value }}</div>',
  },
}

describe('navigation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
    vi.restoreAllMocks()
    const auth = AuthStore()
    auth.accessToken = 'tok'
    auth.refreshToken = 'ref-tok'
    auth.email = 'owner@example.com'
    vi.spyOn(useAppInitialization(), 'loadDashboardData').mockResolvedValue(undefined)
  })

  it('drawer has Home, Channels, Settings', async () => {
    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/dashboard', name: 'dashboard-home', component: { template: '<div />' }, meta: { title: 'Home' } },
        { path: '/dashboard/channels', name: 'channels-list', component: { template: '<div />' }, meta: { title: 'Channels' } },
        { path: '/dashboard/settings', name: 'settings', component: { template: '<div />' }, meta: { title: 'Settings' } },
      ],
    })
    await testRouter.push('/dashboard')
    await testRouter.isReady()

    const wrapper = mount(
      {
        components: { VApp, AppLayout },
        template: '<v-app><AppLayout><div>Body</div></AppLayout></v-app>',
      },
      {
        global: {
          plugins: [makeVuetify(), testRouter],
        },
      },
    )

    await flushPromises()

    const navTitles = wrapper
      .findAll('.v-navigation-drawer .v-list-item-title')
      .map((el) => el.text().trim())

    expect(navTitles).toEqual(['Home', 'Channels', 'Settings'])
    expect(wrapper.find('.v-app-bar').text()).not.toContain('Console')
  })

  it.each([
    ['/dashboard/archived-channels', '/dashboard/channels?filter=archived'],
    ['/dashboard/art-styles', '/dashboard/settings?tab=art-styles'],
    ['/dashboard/prompts', '/dashboard/settings?tab=prompts'],
    ['/dashboard/operations', '/dashboard/settings?tab=usage'],
    ['/dashboard/insights', '/dashboard'],
    ['/dashboard/videos', '/dashboard'],
    ['/dashboard/pitches?channelId=x', '/dashboard/channels/x?stage=idea'],
    ['/dashboard/pitches', '/dashboard'],
  ])('redirects every old address: %s -> %s', async (from, expected) => {
    await router.push(from)
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(expected)
  })

  it('opens Connections after returning from Google', async () => {
    const finishSpy = vi.spyOn(settingsProvider, 'completeDrive').mockResolvedValue(
      ok({ connected: true as const, connectedAt: 100 }),
    )
    vi.spyOn(settingsProvider, 'getUserModels').mockResolvedValue(ok(null))
    vi.spyOn(settingsProvider, 'listCatalog').mockResolvedValue(ok([]))
    vi.spyOn(settingsProvider, 'getKeyStatus').mockResolvedValue(
      ok({ configured: false, usageUsd: null, remainingUsd: null }),
    )

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/dashboard/settings', name: 'settings', component: SettingsView, meta: { title: 'Settings' } },
      ],
    })
    testRouter.beforeEach(driveReturnGuard)

    await testRouter.push('/dashboard/settings?state=abc&code=xyz')
    await testRouter.isReady()

    expect(testRouter.currentRoute.value.name).toBe('settings')
    expect(testRouter.currentRoute.value.query.tab).toBeUndefined()

    const settingsStore = SettingsStore()
    settingsStore.userSettings = {
      textModelId: 't',
      imageModelId: 'i',
      speechModelId: 's',
      speechVoice: 'v',
      videoModelId: 'vid',
      hasOpenRouterKey: false,
    }
    const driveStore = DriveStore()
    vi.spyOn(driveStore, 'fetchStatus').mockResolvedValue(undefined)

    const wrapper = mount(SettingsView, {
      global: {
        plugins: [makeVuetify(), testRouter],
        stubs: stubShared,
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('OpenRouter API Key')
    expect(wrapper.text()).toContain('Google Drive')
    expect(finishSpy).toHaveBeenCalledWith({ code: 'xyz', state: 'abc' })
  })

  it('lists archived channels under the filter', async () => {
    const archived = makeChannel({
      id: 'ch-arch',
      name: 'Old Channel',
      nicheSeed: 'Retired topic',
      status: 'archived',
      timestamp: 42,
    })
    const fetchArchivedSpy = vi.spyOn(channelProvider, 'list').mockImplementation(async (archivedFlag) => {
      if (archivedFlag) return ok([archived])
      return ok([makeChannel({ id: 'ch-live', name: 'Live Channel' })])
    })
    const statusSpy = vi
      .spyOn(channelProvider, 'setStatus')
      .mockResolvedValue(ok({ ...archived, status: 'paused', timestamp: 43 }))

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/dashboard/channels', name: 'channels-list', component: ChannelsListView },
        { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div />' } },
      ],
    })
    await testRouter.push('/dashboard/channels?filter=archived')
    await testRouter.isReady()

    const channelsStore = ChannelsStore()
    channelsStore.channels = [makeChannel({ id: 'ch-live', name: 'Live Channel' })]

    const wrapper = mount(ChannelsListView, {
      global: {
        plugins: [makeVuetify(), testRouter],
        stubs: stubShared,
      },
    })

    await flushPromises()

    expect(fetchArchivedSpy).toHaveBeenCalledWith(true)
    expect(wrapper.findAll('[data-test="metric-card"]')).toHaveLength(0)
    expect(wrapper.text()).toContain('Old Channel')
    expect(wrapper.text()).not.toContain('Live Channel')

    const unarchiveBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Unarchive')
    expect(unarchiveBtn).toBeDefined()
    await unarchiveBtn!.trigger('click')
    await flushPromises()

    expect(statusSpy).toHaveBeenCalledWith('ch-arch', 'unarchive', 42)
  })
})
