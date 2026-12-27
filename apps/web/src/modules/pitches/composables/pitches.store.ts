import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createEntityStore } from '../../../config/store/utils/createEntityStore.util'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import type {
  IBatchPitchesRequest,
  IGeneratePitchesRequest,
  IPitch,
  IPitchListFilters,
} from '@pitches/types/IPitch.types'

export const PitchesStore = defineStore('pitches', () => {
  const { data: pitches, loading, error, set, append, update, setLoading, setError, reset } =
    createEntityStore<IPitch>((a, b) => b.createdAt - a.createdAt)

  const nextCursor = ref<string | undefined>(undefined)
  const selectedPitch = ref<IPitch | null>(null)
  const filters = ref<IPitchListFilters>({})
  const loadingDetail = ref(false)

  const fetchPitches = async (opts?: IPitchListFilters, loadMore = false) => {
    setLoading(true)
    setError(null)
    const activeFilters = opts ?? filters.value
    filters.value = activeFilters

    const res = await pitchProvider.list({
      ...activeFilters,
      cursor: loadMore ? nextCursor.value : undefined,
    })
    setLoading(false)

    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }

    if (loadMore) {
      append(res.data.items)
    } else {
      set(res.data.items)
    }
    nextCursor.value = res.data.nextCursor
    return true
  }

  const fetchPitch = async (id: string) => {
    loadingDetail.value = true
    setError(null)
    const res = await pitchProvider.getById(id)
    loadingDetail.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return null
    }
    selectedPitch.value = res.data
    update(res.data)
    return res.data
  }

  const generatePitches = async (channelId: string, payload: IGeneratePitchesRequest) => {
    setError(null)
    const res = await pitchProvider.generate(channelId, payload)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchPitches(filters.value)
    return true
  }

  const commentPitch = async (id: string, text: string, timestamp: number) => {
    setError(null)
    const res = await pitchProvider.comment(id, text, timestamp)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchPitch(id)
    return true
  }

  const approvePitch = async (id: string, timestamp: number, reason?: string) => {
    setError(null)
    const res = await pitchProvider.approve(id, timestamp, reason)
    if (!res.success) {
      setError(res.message)
      return false
    }
    if (res.data) {
      selectedPitch.value = res.data
      update(res.data)
    }
    return true
  }

  const rejectPitch = async (id: string, timestamp: number, reason?: string) => {
    setError(null)
    const res = await pitchProvider.reject(id, timestamp, reason)
    if (!res.success) {
      setError(res.message)
      return false
    }
    if (res.data) {
      selectedPitch.value = res.data
      update(res.data)
    }
    return true
  }

  const batchPitches = async (payload: IBatchPitchesRequest) => {
    setError(null)
    const res = await pitchProvider.batch(payload)
    if (!res.success) {
      setError(res.message)
      return null
    }
    await fetchPitches(filters.value)
    return res.data
  }

  return {
    pitches,
    nextCursor,
    selectedPitch,
    filters,
    loading,
    loadingDetail,
    error,
    reset,
    fetchPitches,
    fetchPitch,
    generatePitches,
    commentPitch,
    approvePitch,
    rejectPitch,
    batchPitches,
  }
})
