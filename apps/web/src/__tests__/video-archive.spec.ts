import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import VideoArchiveButton from '@production/components/VideoArchiveButton.vue'
import { ProductionStore } from '@production/composables/production.store'
import { productionProvider } from '@production/providers/production.provider'
import productionRepository from '@production/repository/production.repository'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import type { IVideo, VideoStatus } from '@production/types/IProduction.types'

const video = (status: VideoStatus, videoKey?: string): IVideo => ({
  id: 'v1',
  channelId: 'c1',
  pitchId: 'p1',
  status,
  steps: {},
  costEntries: [],
  totalCostUsd: 0,
  ...(videoKey ? { package: { title: 't', description: '', tags: [], thumbKey: '', thumbText: '', videoKey } } : {}),
  reviewComments: [],
  createdAt: 1,
  timestamp: 1,
})

const render = (v: IVideo) => mount(VideoArchiveButton, { props: { video: v }, global: { plugins: [createVuetify()] } })

// jsdom has no ResizeObserver; Vuetify's loading spinner needs one
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
enableAutoUnmount(afterEach)

describe('Drive archive', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('posts to the archive route and expects 202', async () => {
    const post = vi
      .spyOn(productionRepository, 'archiveVideo')
      .mockResolvedValue({ statusCode: 202, message: 'Archive started', data: {} })
    const result = await productionProvider.archiveVideo('v1')
    expect(post).toHaveBeenCalledWith('v1')
    expect(result.success).toBe(true)
  })

  it('shows the button only for a finished video with a rendered file', () => {
    expect(render(video('awaiting_approval', 'k')).find('button').exists()).toBe(true)
    expect(render(video('rendering', 'k')).find('button').exists()).toBe(false)
    expect(render(video('failed', 'k')).find('button').exists()).toBe(false)
    expect(render(video('approved')).find('button').exists()).toBe(false)
  })

  it('claims only that the archive started', async () => {
    const archive = vi
      .spyOn(productionProvider, 'archiveVideo')
      .mockResolvedValue({ success: true, message: 'Archive started', statusCode: 202, data: {} })
    const wrapper = render(video('approved', 'k'))
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(archive).toHaveBeenCalledWith('v1')
    expect(SnackbarStore().message).toBe('Archive started. Nothing is uploaded if Google Drive is not linked.')
  })

  it('shows the Conflict returned during a rebuild', async () => {
    vi.spyOn(productionProvider, 'archiveVideo').mockResolvedValue({
      success: false,
      message: 'Only finished videos can be archived',
      statusCode: 409,
      data: null,
    })
    const wrapper = render(video('approved', 'k'))
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(SnackbarStore().message).toBe('Only finished videos can be archived')
    expect(SnackbarStore().color).toBe('error')
    expect(ProductionStore().error).toBe('Only finished videos can be archived')
  })
})
