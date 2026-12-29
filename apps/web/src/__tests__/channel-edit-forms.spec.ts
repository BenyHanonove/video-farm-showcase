import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import ArtStyleDialog from '@art-styles/components/ArtStyleDialog.vue'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import { artStyleProvider } from '@art-styles/providers/artStyle.provider'
import type { IArtStyle } from '@art-styles/types/IArtStyle.types'
import ChannelSettingsPanel from '@channels/components/ChannelSettingsPanel.vue'
import type { IChannel } from '@channels/types/IChannel.types'

const channel: IChannel = {
  id: 'c1',
  name: 'History',
  language: 'en',
  nicheSeed: 'seed',
  status: 'active',
  bibleStatus: 'generating',
  youtubeLinked: false,
  createdAt: 1,
  timestamp: 5,
}
const style: IArtStyle = { id: 's1', name: 'Ink', basePrompt: 'ink', createdAt: 1, timestamp: 2 }
const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })

const options = () => ({
  plugins: [createVuetify()],
  stubs: {
    VDialog: { template: '<div><slot /></div>' },
    DialogPortal: { template: '<div><slot /></div>' },
    StatusChip: true,
  },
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

describe('channel edit forms', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('keeps unsaved settings when polling replaces the channel', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([style]))
    const wrapper = mount(ChannelSettingsPanel, { props: { channel }, global: options() })
    await flushPromises()
    const name = wrapper.find('input')
    await name.setValue('Typed')

    await wrapper.setProps({ channel: { ...channel } })
    expect(name.element.value).toBe('Typed')

    await wrapper.setProps({ channel: { ...channel, name: 'Server', timestamp: 6 } })
    expect(name.element.value).toBe('Server')
  })

  it('saves again with the refetched style after a conflict', async () => {
    vi.spyOn(artStyleProvider, 'list').mockResolvedValue(ok([{ ...style, timestamp: 7 }]))
    const update = vi
      .spyOn(artStyleProvider, 'update')
      .mockResolvedValueOnce({ success: false, message: 'Stale', statusCode: 409, data: null })
      .mockResolvedValueOnce(ok({ ...style, timestamp: 8 }))
    const wrapper = mount(ArtStyleDialog, {
      props: { modelValue: false, artStyle: style },
      global: options(),
    })
    ArtStylesStore()
    await wrapper.setProps({ modelValue: true })
    const save = wrapper.findAll('button').find((b) => b.text() === 'Save')!

    await save.trigger('click')
    await flushPromises()
    await save.trigger('click')
    await flushPromises()

    expect(update.mock.calls.map((c) => c[1].timestamp)).toEqual([2, 7])
  })
})
