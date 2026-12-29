import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import IdeaView from '@pitches/views/IdeaView.vue'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { productionProvider } from '@production/providers/production.provider'
import { channelProvider } from '@channels/providers/channel.provider'
import type { IPitch } from '@pitches/types/IPitch.types'
import type { IChannel } from '@channels/types/IChannel.types'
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
const fail = (message = 'Not found', statusCode = 404) => ({ success: false, message, statusCode, data: null })

const pitch = (over: Partial<IPitch> = {}): IPitch => ({
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  title: 'Mystery of the Deep',
  brief: {
    hook: 'What hides below?',
    story: 'A long descent into the trench.',
    angle: 'Science meets suspense.',
    ending: 'A surprising discovery.',
  },
  conceptThumbKey: 'k1',
  conceptThumbUrl: 'https://example.com/thumb.jpg',
  revisions: [],
  createdAt: 1000,
  timestamp: 5,
  ...over,
})

const channel = (over: Partial<IChannel> = {}): IChannel => ({
  id: 'c1',
  name: 'Ocean Secrets',
  nicheSeed: 'deep ocean',
  language: 'en',
  status: 'active',
  bibleStatus: 'approved',
  youtubeLinked: false,
  createdAt: 1000,
  timestamp: 1,
  ...over,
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
  createdAt: 2000,
  timestamp: 2,
  ...over,
})

const button = (text: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)

const HINT = 'Clips cost more. Uses the video model from Settings.'
// reka-ui selects a tab on mousedown, not on click
const choose = async (label: string) => {
  button(label)!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }))
  await flushPromises()
}
const selected = (label: string) => button(label)?.getAttribute('aria-selected')

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard/channels/:id', name: 'channel-detail', component: { template: '<div />' } },
      { path: '/dashboard/channels/:id/ideas/:pitchId', name: 'idea', component: IdeaView },
      { path: '/dashboard/channels/:id/videos/:videoId', name: 'video', component: { template: '<div />' } },
    ],
  })

const mountView = async (path = '/dashboard/channels/c1/ideas/p1') => {
  const router = makeRouter()
  await router.push(path)
  await router.isReady()
  const wrapper = mount(IdeaView, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: {
        StatusChip: true,
        PitchEditorDialog: {
          props: ['modelValue', 'pitch'],
          template: '<div v-if="modelValue" data-test="editor">Editor</div>',
        },
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  vi.spyOn(channelProvider, 'getById').mockResolvedValue(ok(channel()))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('IdeaView', () => {
  it('shows the title, stage line and next step', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('Mystery of the Deep')
    for (const label of ['Idea', 'Script', 'Building', 'Review', 'Publish']) {
      expect(wrapper.text()).toContain(label)
    }
    expect(wrapper.text()).toContain('Now: Approve or reject this idea.')
    expect(wrapper.text()).toContain('What hides below?')
    expect(button('Approve')).toBeDefined()
    expect(button('Reject')).toBeDefined()
    expect(button('Revise')).toBeDefined()
    expect(button('Edit')).toBeDefined()
    expect(wrapper.find('a[href="/dashboard/channels/c1"]').exists()).toBe(true)
  })

  it('offers approve only while the idea waits', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch({ status: 'revising' })))
    await mountView()

    expect(button('Approve')).toBeUndefined()
    expect(button('Reject')).toBeUndefined()
    expect(button('Revise')).toBeUndefined()
    expect(button('Mixed')).toBeUndefined()
    expect(button('Edit')).toBeDefined()
  })

  it('approves with the chosen visuals', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    const approve = vi.spyOn(pitchProvider, 'approve').mockResolvedValue(fail('Stale', 409))
    const { wrapper } = await mountView()

    expect(selected('Images')).toBe('true')
    expect(wrapper.text()).not.toContain(HINT)

    await choose('Mixed')
    expect(wrapper.text()).toContain(HINT)
    button('Approve')!.click()
    await flushPromises()

    expect(approve).toHaveBeenCalledWith('p1', 5, '', 'mixed')
    // A failed approval keeps the choice
    expect(selected('Mixed')).toBe('true')
  })

  it('goes back to Images on another idea', async () => {
    vi.spyOn(pitchProvider, 'getById').mockImplementation(async (id) => ok(pitch({ id })))
    const { router } = await mountView()
    await choose('Clips')

    await router.push('/dashboard/channels/c1/ideas/p2')
    await flushPromises()
    expect(selected('Images')).toBe('true')
  })

  it('moves to the video once the build exists', async () => {
    vi.useFakeTimers()
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    vi.spyOn(pitchProvider, 'approve').mockResolvedValue(ok(pitch({ status: 'approved', timestamp: 6 })))
    const listVideos = vi
      .spyOn(productionProvider, 'listVideos')
      .mockResolvedValueOnce(ok({ items: [] }))
      .mockResolvedValueOnce(ok({ items: [video({ id: 'v42', pitchId: 'p1' })] }))

    const { wrapper, router } = await mountView()
    button('Approve')!.click()
    await flushPromises()

    expect(wrapper.text()).toContain('Starting the build')
    expect(router.currentRoute.value.name).toBe('idea')

    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(listVideos).toHaveBeenCalledWith({ channelId: 'c1' })
    expect(router.currentRoute.value.name).toBe('idea')

    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('video')
    expect(router.currentRoute.value.params).toEqual({ id: 'c1', videoId: 'v42' })
  })

  it('says not found for an unknown idea and links back to the channel', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(fail('Not found', 404))
    const { wrapper } = await mountView('/dashboard/channels/c1/ideas/missing')

    expect(wrapper.text()).toContain('Not found')
    const back = wrapper.find('a[href="/dashboard/channels/c1"]')
    expect(back.exists()).toBe(true)
  })

  it('redirects to the channel when the idea is deleted', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok(pitch()))
    const { router } = await mountView()
    const store = PitchesStore()
    store.selectedPitch = null
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('channel-detail')
    expect(router.currentRoute.value.params).toEqual({ id: 'c1' })
  })

  it('ignores a stale selected pitch and stops polling when not found', async () => {
    vi.useFakeTimers()
    const store = PitchesStore()
    store.selectedPitch = pitch({ id: 'missing', status: 'revising' })
    const getById = vi.spyOn(pitchProvider, 'getById').mockResolvedValue(fail('Not found', 404))
    const { wrapper } = await mountView('/dashboard/channels/c1/ideas/missing')

    expect(wrapper.text()).toContain('Not found')
    expect(wrapper.find('.idea-view > [role="progressbar"]').exists()).toBe(false)
    getById.mockClear()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(getById).not.toHaveBeenCalled()
  })
})
