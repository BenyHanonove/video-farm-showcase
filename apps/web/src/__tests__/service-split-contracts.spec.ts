import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import { buildChannelPatch } from '@channels/utils/channelPatch.util'
import type { IChannel } from '@channels/types/IChannel.types'
import ChannelsListView from '@channels/views/ChannelsListView.vue'
import HomeView from '@channels/views/HomeView.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { artStyleProvider } from '@art-styles/providers/artStyle.provider'
import { channelProvider } from '@channels/providers/channel.provider'
import { insightsProvider } from '@insights/providers/insights.provider'
import { InsightsStore } from '@insights/composables/insights.store'
import { settingsProvider } from '@settings/providers/settings.provider'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import { productionProvider } from '@production/providers/production.provider'
import ModelsTab from '@settings/components/ModelsTab.vue'
import ArtStyleDialog from '@art-styles/components/ArtStyleDialog.vue'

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
  id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  name: 'History',
  language: 'en',
  nicheSeed: 'Ancient stories',
  status: 'active',
  bibleStatus: 'ready',
  artStyleId: '01ARZ3NDEKTSV4RRFFQ69G5FA1',
  createdAt: 1,
  timestamp: 5,
  ...over,
})

const createTestRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard', name: 'dashboard-home', component: { template: '<div />' } },
      { path: '/dashboard/channels', name: 'channels-list', component: { template: '<div />' } },
      { path: '/dashboard/settings', name: 'settings', component: { template: '<div />' } },
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div />' } },
    ],
  })

describe('service-split dashboard contracts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('blocks channel creation when no art style exists and tells the user to create one first', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([]))
    const createSpy = vi.spyOn(channelProvider, 'create')
    const router = createTestRouter()
    await router.push('/dashboard')
    await router.isReady()

    mount(CreateChannelDialog, {
      attachTo: document.body,
      props: { modelValue: true },
      global: { plugins: [router] },
    })
    await flushPromises()

    const bodyText = document.body.textContent ?? ''
    expect(bodyText.toLowerCase()).toContain('create an art style first')

    const nameInput = document.body.querySelector<HTMLInputElement>('#create-channel-name')
    const nicheInput = document.body.querySelector<HTMLTextAreaElement>('#create-channel-niche')
    if (nameInput) {
      nameInput.value = 'New Channel'
      nameInput.dispatchEvent(new Event('input'))
    }
    if (nicheInput) {
      nicheInput.value = 'Deep history'
      nicheInput.dispatchEvent(new Event('input'))
    }
    await flushPromises()

    const submitBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Create',
    )
    expect(submitBtn?.hasAttribute('disabled')).toBe(true)

    const form = document.body.querySelector('form')
    form?.dispatchEvent(new Event('submit', { cancelable: true }))
    await flushPromises()
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('never emits defaultArtStyleId from buildChannelPatch and supports artStyleId + voiceId', () => {
    const channel = makeChannel({ voiceId: 'alloy' })
    const patch = buildChannelPatch(
      channel,
      {
        name: 'History',
        nicheSeed: 'Ancient stories',
        artStyleId: '01ARZ3NDEKTSV4RRFFQ69G5FA2',
        voiceId: 'nova',
      },
    )
    expect(patch).toEqual({
      artStyleId: '01ARZ3NDEKTSV4RRFFQ69G5FA2',
      voiceId: 'nova',
      timestamp: 5,
    })
    expect('defaultArtStyleId' in (patch ?? {})).toBe(false)
  })

  it('never sends speechVoice when saving default models in ModelsTab', async () => {
    vi.spyOn(settingsProvider, 'getUserModels').mockResolvedValue(
      ok({
        textModelId: 'openai/gpt-4.1',
        imageModelId: 'openai/gpt-image-1',
        speechModelId: 'openai/tts-1',
        videoModelId: 'openai/sora-2',
      }),
    )
    vi.spyOn(settingsProvider, 'listCatalog').mockResolvedValue(ok([]))
    vi.spyOn(settingsProvider, 'listGlobalModels').mockResolvedValue(ok([]))
    vi.spyOn(settingsProvider, 'getKeyStatus').mockResolvedValue(ok({ configured: false }))
    const saveSpy = vi.spyOn(settingsProvider, 'selectUserModels').mockResolvedValue(
      ok({
        textModelId: 'openai/gpt-4.1',
        imageModelId: 'openai/gpt-image-1',
        speechModelId: 'openai/tts-1',
        videoModelId: 'openai/sora-2',
      }),
    )

    const wrapper = mount(ModelsTab)
    await flushPromises()

    expect(wrapper.find('#default-speech-voice').exists()).toBe(false)

    const saveBtn = wrapper.findAll('button').find((b) => b.text().trim() === 'Save Defaults')
    await saveBtn?.trigger('click')
    await flushPromises()

    expect(saveSpy).toHaveBeenCalledTimes(1)
    const sentPayload = saveSpy.mock.calls[0]?.[0] ?? {}
    expect('speechVoice' in sentPayload).toBe(false)
    // The route schema is strict, so only these four fields may be sent
    expect(sentPayload).toEqual({
      textModelId: 'openai/gpt-4.1',
      imageModelId: 'openai/gpt-image-1',
      speechModelId: 'openai/tts-1',
      videoModelId: 'openai/sora-2',
    })
  })

  it('counts linked channels on the dashboard from GET /youtube/links', async () => {
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [] }))
    vi.spyOn(productionProvider, 'listVideos').mockResolvedValue(ok({ items: [] }))
    const linksSpy = vi.spyOn(insightsProvider, 'listYoutubeLinks').mockResolvedValue(
      ok({
        items: [
          { channelId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', linkedAt: 100 },
          { channelId: '01ARZ3NDEKTSV4RRFFQ69G5FA2', linkedAt: 200 },
        ],
      }),
    )

    const channelsStore = ChannelsStore()
    channelsStore.channels = [
      makeChannel({ id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }),
      makeChannel({ id: '01ARZ3NDEKTSV4RRFFQ69G5FA2' }),
    ]

    const insightsStore = InsightsStore()
    await insightsStore.fetchYoutubeLinks()
    expect(linksSpy).toHaveBeenCalledTimes(1)
    expect(insightsStore.linkedCount).toBe(2)

    const router = createTestRouter()
    await router.push('/dashboard')
    await router.isReady()

    const wrapper = mount(HomeView, {
      global: {
        plugins: [router],
        stubs: {
          PageHeader: true,
          EmptyState: true,
          WorkRow: true,
          CreateChannelDialog: true,
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Linked channels: 2')
  })

  it('shows the YouTube badge of each channel card from GET /youtube/links', async () => {
    vi.spyOn(insightsProvider, 'listYoutubeLinks').mockResolvedValue(
      ok({ items: [{ channelId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', linkedAt: 100 }] }),
    )
    ChannelsStore().channels = [
      makeChannel({ name: 'Linked one' }),
      makeChannel({ id: '01ARZ3NDEKTSV4RRFFQ69G5FA2', name: 'Other one' }),
    ]
    const router = createTestRouter()
    await router.push('/dashboard')
    await router.isReady()

    const wrapper = mount(ChannelsListView, {
      global: {
        plugins: [router],
        stubs: { PageHeader: true, EmptyState: true, StatusChip: true, CreateChannelDialog: true },
      },
    })
    await flushPromises()

    const cardText = (name: string) => wrapper.findAll('.group').find((c) => c.text().includes(name))?.text()
    expect(cardText('Linked one')).toContain('YouTube Linked')
    expect(cardText('Other one')).toContain('Not Linked')
  })

  it('submits palette and aspectRatio from ArtStyleDialog with defaults [] and 16:9', async () => {
    const createSpy = vi.spyOn(artStyleProvider, 'create').mockResolvedValue(
      ok({
        id: '01ARZ3NDEKTSV4RRFFQ69G5FA1',
        name: 'Ink',
        basePrompt: 'ink drawing',
        palette: ['#112233', '#AABBCC'],
        aspectRatio: '16:9',
        createdAt: 1,
        timestamp: 1,
      }),
    )

    const wrapper = mount(ArtStyleDialog, {
      attachTo: document.body,
      props: { modelValue: false, artStyle: null },
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const nameInput = document.body.querySelector<HTMLInputElement>('#art-style-name')
    const baseInput = document.body.querySelector<HTMLTextAreaElement>('#art-style-base-prompt')
    const paletteInput = document.body.querySelector<HTMLInputElement>('#art-style-palette')
    expect(paletteInput).not.toBeNull()

    if (nameInput) {
      nameInput.value = 'Ink'
      nameInput.dispatchEvent(new Event('input'))
    }
    if (baseInput) {
      baseInput.value = 'ink drawing'
      baseInput.dispatchEvent(new Event('input'))
    }
    if (paletteInput) {
      paletteInput.value = '#112233, #AABBCC'
      paletteInput.dispatchEvent(new Event('input'))
    }
    await flushPromises()

    const saveBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Save',
    )
    saveBtn?.click()
    await flushPromises()

    expect(createSpy).toHaveBeenCalledWith({
      name: 'Ink',
      basePrompt: 'ink drawing',
      palette: ['#112233', '#AABBCC'],
      aspectRatio: '16:9',
    })
  })
})
