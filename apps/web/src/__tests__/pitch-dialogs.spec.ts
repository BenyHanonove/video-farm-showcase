import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import PitchEditorDialog from '@pitches/components/PitchEditorDialog.vue'
import PitchCreateDialog from '@pitches/components/PitchCreateDialog.vue'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import { chatProvider } from '@shared/providers/chat.provider'
import { PitchesStore } from '@pitches/composables/pitches.store'
import type { IPitch } from '@pitches/types/IPitch.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const pitch: IPitch = {
  id: 'p1',
  channelId: 'c1',
  status: 'pending_review',
  revision: 1,
  title: 'Old title',
  summary: 'Old summary',
  conceptThumbKey: 'k1',
  revisions: [],
  createdAt: 1,
  timestamp: 5,
}
const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })

const options = () => ({
  plugins: [createVuetify()],
  stubs: { VDialog: { template: '<div><slot /></div>' }, StatusChip: true },
})

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
enableAutoUnmount(afterEach)

const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text() === text)!
const field = (w: VueWrapper, label: string) =>
  w
    .findAll('.v-input')
    .find((i) => i.find('label').text() === label)!
    .find<HTMLInputElement>('input, textarea:not(.v-textarea__sizer)')

// The dialog always shows the store copy, as the view passes it
const openEditor = async (start: IPitch) => {
  const store = PitchesStore()
  store.selectedPitch = start
  const wrapper = mount(PitchEditorDialog, {
    props: { modelValue: false, pitch: start },
    global: options(),
  })
  store.$subscribe(() => {}, { flush: 'sync' })
  await wrapper.setProps({ modelValue: true })
  return { wrapper, store }
}

describe('PitchEditorDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.spyOn(chatProvider, 'getThread').mockResolvedValue(ok({ items: [], pending: false }))
  })
  afterEach(() => vi.useRealTimers())

  it('keeps typed text when the pitch is refetched, and saves only what changed', async () => {
    const update = vi.spyOn(pitchProvider, 'update').mockResolvedValue(ok({ ...pitch, timestamp: 7 }))
    const { wrapper } = await openEditor(pitch)
    await field(wrapper, 'Summary').setValue('Typed')

    await wrapper.setProps({ pitch: { ...pitch, title: 'Server title', timestamp: 6 } })
    expect(field(wrapper, 'Summary').element.value).toBe('Typed')
    expect(field(wrapper, 'Title').element.value).toBe('Server title')

    await button(wrapper, 'Save').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledWith('p1', { summary: 'Typed', timestamp: 6 })
  })

  it('saves again with the new timestamp after a conflict', async () => {
    vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok({ ...pitch, timestamp: 8 }))
    const update = vi
      .spyOn(pitchProvider, 'update')
      .mockResolvedValueOnce({ success: false, message: 'Stale', statusCode: 409, data: null })
      .mockResolvedValueOnce(ok({ ...pitch, timestamp: 9 }))
    const { wrapper, store } = await openEditor(pitch)
    await field(wrapper, 'Length (minutes)').setValue('12')

    await button(wrapper, 'Save').trigger('click')
    await flushPromises()
    await wrapper.setProps({ pitch: store.selectedPitch })
    await button(wrapper, 'Save').trigger('click')
    await flushPromises()

    expect(update.mock.calls.map((c) => c[1])).toEqual([
      { targetMinutes: 12, timestamp: 5 },
      { targetMinutes: 12, timestamp: 8 },
    ])
  })

  it('polls a thumbnail job and reports a failure when the picture is unchanged', async () => {
    vi.useFakeTimers()
    const get = vi.spyOn(pitchProvider, 'getById').mockResolvedValue(ok({ ...pitch, timestamp: 7 }))
    vi.spyOn(pitchProvider, 'regenerateThumbnail').mockResolvedValue(
      ok({ ...pitch, status: 'revising', timestamp: 6 }),
    )
    const { wrapper, store } = await openEditor(pitch)

    await button(wrapper, 'New thumbnail').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.setProps({ pitch: store.selectedPitch })
    expect(button(wrapper, 'Save').attributes('disabled')).toBeDefined()

    await vi.advanceTimersByTimeAsync(5000)
    await wrapper.setProps({ pitch: store.selectedPitch })
    await vi.advanceTimersByTimeAsync(20000)

    expect(get).toHaveBeenCalledTimes(1)
    expect(SnackbarStore().color).toBe('error')
  })
})

describe('PitchCreateDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('sends only the filled fields', async () => {
    const create = vi.spyOn(pitchProvider, 'create').mockResolvedValue(ok(pitch))
    vi.spyOn(pitchProvider, 'list').mockResolvedValue(ok({ items: [pitch] }))
    const wrapper = mount(PitchCreateDialog, {
      props: { modelValue: false, defaultChannelId: 'c1' },
      global: options(),
    })
    await wrapper.setProps({ modelValue: true })
    await field(wrapper, 'Title').setValue('A new idea')
    await field(wrapper, 'Research notes').setValue('My notes')

    await button(wrapper, 'Create').trigger('click')
    await flushPromises()

    expect(create).toHaveBeenCalledWith('c1', {
      title: 'A new idea',
      research: { origin: 'owner', notes: 'My notes', facts: [] },
    })
    expect(wrapper.emitted('created')).toEqual([['p1']])
  })
})
