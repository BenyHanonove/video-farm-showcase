import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { createMemoryHistory, createRouter } from 'vue-router'
import ChatPanel from '@shared/components/chat/ChatPanel.vue'
import VideoChatDialog from '@production/components/VideoChatDialog.vue'
import RerenderAlert from '@production/components/RerenderAlert.vue'
import PitchEditorDialog from '@pitches/components/PitchEditorDialog.vue'
import SceneEditorRow from '@production/components/SceneEditorRow.vue'
import VideosView from '@production/views/VideosView.vue'
import { ProductionStore } from '@production/composables/production.store'
import { chatProvider } from '@shared/providers/chat.provider'
import { productionProvider } from '@production/providers/production.provider'
import { PitchesStore } from '@pitches/composables/pitches.store'
import type { IPitch } from '@pitches/types/IPitch.types'
import type { IVideo } from '@production/types/IProduction.types'
import type { IChatMessage } from '@shared/types/IChat.types'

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
const global = () => ({
  plugins: [createVuetify()],
  stubs: {
    VDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
    StatusChip: true,
  },
})

const proposal: IChatMessage = {
  id: 'm1',
  role: 'ai',
  target: 'video',
  text: 'A shorter title.',
  proposal: { title: 'New title', 'narration:3': 'Said' },
  before: { title: 'Old title', 'narration:3': '' },
  createdAt: 1,
}
const threadOf = (...items: IChatMessage[]) =>
  vi.spyOn(chatProvider, 'getThread').mockResolvedValue(ok({ items, pending: false }))

const video = (over: Partial<IVideo> = {}): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p1',
  status: 'awaiting_approval',
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  reviewComments: [],
  package: { title: 'Old title', description: 'D', tags: [], thumbKey: 'k', thumbText: 'T', videoKey: 'v' },
  createdAt: 1,
  timestamp: 7,
  ...over,
})

const button = (text: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)
const click = async (text: string) => {
  button(text)!.click()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('ChatPanel', () => {
  const panel = (props: Record<string, unknown> = {}) =>
    mount(ChatPanel, {
      attachTo: document.body,
      props: { api: 'production', path: '/videos/v1', target: 'video', canApply: true, onChanged: vi.fn(), ...props },
      global: global(),
    })

  it('shows what a proposal replaces and applies it on a click', async () => {
    threadOf(proposal)
    const apply = vi
      .spyOn(chatProvider, 'apply')
      .mockResolvedValue(ok({ message: { ...proposal, appliedAt: 2 }, pending: false }))
    const wrapper = panel()
    await flushPromises()
    for (const text of ['Title', 'New title', 'Old title', 'Scene 3 narration', '(empty)']) {
      expect(wrapper.text()).toContain(text)
    }
    await click('Apply')
    expect(apply).toHaveBeenCalledWith('production', '/videos/v1', 'm1')
    expect(button('Apply')).toBeUndefined()
    expect(button('Undo')).toBeDefined()
  })

  it('offers no apply when the item cannot change', async () => {
    threadOf(proposal)
    const wrapper = panel({ canApply: false })
    await flushPromises()
    expect(wrapper.text()).toContain('New title')
    expect(button('Apply')).toBeUndefined()
  })

  it('applies a thumbnail proposal only where the drawing can be followed', async () => {
    threadOf({ ...proposal, target: 'thumbnail' })
    const wrapper = panel({ target: 'script' })
    await flushPromises()
    expect(button('Apply')).toBeUndefined()
    expect(wrapper.text()).toContain('from the video chat')
    await wrapper.setProps({ drawing: async () => false })
    expect(button('Apply')).toBeDefined()
  })

  it('sends the typed text with its target and keeps it when refused', async () => {
    threadOf()
    const send = vi
      .spyOn(chatProvider, 'send')
      .mockResolvedValueOnce({ success: false, message: 'Busy', statusCode: 409, data: null })
      .mockResolvedValueOnce(ok({ ...proposal, role: 'owner' as const }))
    const wrapper = panel()
    await flushPromises()
    const input = new DOMWrapper(wrapper.find('textarea').element)
    await input.setValue(' Shorter ')
    await click('Send')
    expect(send).toHaveBeenCalledWith('production', '/videos/v1', { text: 'Shorter', target: 'video' })
    expect(wrapper.text()).toContain('Busy')
    expect(wrapper.find('textarea').element.value).toBe(' Shorter ')
    await click('Send')
    expect(wrapper.find('textarea').element.value).toBe('')
  })
})

describe('RerenderAlert', () => {
  it('renders again only after a confirmation that names the cost', async () => {
    const rerender = vi.spyOn(productionProvider, 'rerender').mockResolvedValue(ok({ started: true }))
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(video({ status: 'preparing' })))
    const wrapper = mount(RerenderAlert, {
      attachTo: document.body,
      props: { video: video({ needsRender: true, failure: { step: 'assets', message: 'Out of credit' } }) },
      global: global(),
    })
    expect(wrapper.text()).toContain('Out of credit')
    await click('Rerender')
    expect(rerender).not.toHaveBeenCalled()
    expect(wrapper.text()).toMatch(/costs money.*14 days/s)
    await click('Start paid rerender')
    expect(rerender).toHaveBeenCalledWith('v1', 7)
    expect(wrapper.emitted('started')).toHaveLength(1)
  })

  it('is hidden when nothing changed', () => {
    const wrapper = mount(RerenderAlert, { props: { video: video() }, global: global() })
    expect(wrapper.text()).toBe('')
  })
})

describe('VideoChatDialog', () => {
  const open = async (shown: IVideo) => {
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(ok(shown))
    const wrapper = mount(VideoChatDialog, {
      attachTo: document.body,
      props: { modelValue: true, video: shown },
      global: {
        ...global(),
        plugins: [createVuetify(), createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: {} }] })],
      },
    })
    await flushPromises()
    return wrapper
  }

  it('talks about the thumbnail when chosen', async () => {
    threadOf()
    const send = vi.spyOn(chatProvider, 'send').mockResolvedValue(ok(proposal))
    const wrapper = await open(video())
    await click('Thumbnail')
    await new DOMWrapper(wrapper.find('textarea').element).setValue('Brighter')
    await click('Send')
    expect(send).toHaveBeenCalledWith('production', '/videos/v1', { text: 'Brighter', target: 'thumbnail' })
  })

  it('stops following a rerender that failed and shows why', async () => {
    vi.useFakeTimers()
    threadOf()
    const wrapper = await open(video({ needsRender: true }))
    const get = vi
      .spyOn(productionProvider, 'getVideo')
      .mockResolvedValue(ok(video({ status: 'failed', failure: { step: 'render', message: 'Machine lost' } })))
    wrapper.findComponent(RerenderAlert).vm.$emit('started')
    await vi.advanceTimersByTimeAsync(6000)
    expect(wrapper.text()).toContain('Machine lost')
    get.mockClear()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(get).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('shows replies on a published video but no apply', async () => {
    threadOf(proposal)
    const wrapper = await open(video({ status: 'published' }))
    expect(wrapper.text()).toContain('A shorter title.')
    expect(button('Apply')).toBeUndefined()
  })
})

describe('PitchEditorDialog chat', () => {
  it('applies a proposal to the pitch in the form', async () => {
    const pitch: IPitch = {
      id: 'p1',
      channelId: 'c1',
      status: 'pending_review',
      revision: 1,
      title: 'Old title',
      summary: 'S',
      conceptThumbKey: 'k',
      revisions: [],
      createdAt: 1,
      timestamp: 5,
    }
    threadOf({ ...proposal, target: 'pitch', proposal: { title: 'New title' }, before: { title: 'Old title' } })
    vi.spyOn(chatProvider, 'apply').mockResolvedValue(
      ok({ message: { ...proposal, appliedAt: 2 }, pitch: { ...pitch, title: 'New title', timestamp: 6 } }),
    )
    const store = PitchesStore()
    store.selectedPitch = pitch
    mount(PitchEditorDialog, { attachTo: document.body, props: { modelValue: true, pitch }, global: global() })
    await flushPromises()
    await click('Apply')
    expect(store.selectedPitch?.title).toBe('New title')
  })
})

describe('VideosView', () => {
  it('asks for a rerender only on a video in review', () => {
    const store = ProductionStore()
    store.videos = [video({ needsRender: true }), video({ id: 'v2', status: 'failed', needsRender: true })]
    const wrapper = mount(VideosView, {
      global: {
        plugins: [createVuetify(), createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: {} }] })],
        stubs: {
          PageHeader: true,
          StatusChip: true,
          EmptyState: true,
          MetricCard: true,
          VideoReviewDialog: true,
          VideoChatDialog: true,
        },
      },
    })
    expect(wrapper.text().split('Needs rerender')).toHaveLength(2)
  })
})

describe('SceneEditorRow', () => {
  it('has no overlay text field', () => {
    const scene = { key: 1, speech: 'a', picture: 'b', overlayText: 'kept', pause: false, visual: 'image' as const, visualPrompt: '' }
    const wrapper = mount(SceneEditorRow, {
      props: { modelValue: scene, number: 1, editable: true, disabled: false, problem: '', canInsert: true, canRemove: true },
      global: global(),
    })
    expect(wrapper.text()).not.toContain('Overlay')
  })
})
