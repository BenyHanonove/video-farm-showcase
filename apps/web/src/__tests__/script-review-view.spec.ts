import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { createVuetify } from 'vuetify'
import { h } from 'vue'
import ScriptStage from '@production/components/ScriptStage.vue'
import { productionProvider } from '@production/providers/production.provider'
import { chatProvider } from '@shared/providers/chat.provider'

// jsdom has no ResizeObserver or visualViewport; Vuetify's fields and overlays need them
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

const button = (text: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)

const render = async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/dashboard/channels/:id/videos/:videoId', component: () => h(ScriptStage, { videoId: 'v1' }) }],
  })
  await router.push('/dashboard/channels/c1/videos/v1')
  await router.isReady()
  const wrapper = mount({ render: () => h(RouterView) }, {
    attachTo: document.body,
    global: { plugins: [createVuetify(), router], stubs: { PageHeader: true, StatusChip: true, EmptyState: true } },
  })
  await flushPromises()
  return wrapper
}

describe('ScriptStage', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue({ success: false, message: '', statusCode: 404, data: null })
    vi.spyOn(chatProvider, 'getThread').mockResolvedValue(ok({ items: [], pending: false }))
    vi.spyOn(productionProvider, 'getScript').mockResolvedValue(
      ok({
        videoId: 'v1',
        status: 'awaiting_script_approval' as const,
        timestamp: 5,
        editable: true,
        chapters: [],
        scenes: [
          { no: 1, speech: 'Hello', overlayText: '', visual: 'image' as const, picture: 'A', visualPrompt: 'A', pause: false, estSeconds: 1 },
        ],
      }),
    )
  })

  it('approves only after a confirmation, and not with unsaved edits', async () => {
    const approve = vi.spyOn(productionProvider, 'approveScript').mockResolvedValue(ok({ started: true }))
    const wrapper = await render()

    const speech = new DOMWrapper(wrapper.find('textarea').element)
    await speech.setValue('Changed')
    expect(button('Approve')?.disabled).toBe(true)
    await speech.setValue('Hello')

    button('Approve')!.click()
    await flushPromises()
    expect(approve).not.toHaveBeenCalled()

    button('Start paid build')!.click()
    await flushPromises()
    expect(approve).toHaveBeenCalledWith('v1', 5)
  })
})
