import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createEntityStore } from '../../../config/store/utils/createEntityStore.util'
import { pitchProvider } from '@pitches/providers/pitch.provider'
import type {
  IBatchPitchesRequest,
  ICreatePitchRequest,
  IPitchThumbnailRequest,
  IUpdatePitchRequest,
  IGeneratePitchesRequest,
  IPitch,
  IPitchListFilters,
  IVisuals,
} from '@pitches/types/IPitch.types'

export const PitchesStore = defineStore('pitches', () => {
  const { data: pitches, loading, error, set, append, update, remove, setLoading, setError, reset } =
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

  // Store a server copy without selecting it; write replies carry no thumbnail link
  const applyPitch = (next: IPitch) => {
    const selected = selectedPitch.value?.id === next.id ? selectedPitch.value : null
    const old = selected ?? pitches.value.find((p) => p.id === next.id)
    const conceptThumbUrl =
      next.conceptThumbUrl ?? (old?.conceptThumbKey === next.conceptThumbKey ? old?.conceptThumbUrl : undefined)
    const merged = { ...next, ...(conceptThumbUrl ? { conceptThumbUrl } : {}) }
    update(merged)
    if (selected) selectedPitch.value = merged
  }

  const refreshPitch = async (id: string) => {
    const res = await pitchProvider.getById(id)
    if (!res.success || !res.data) return null
    applyPitch(res.data)
    return res.data
  }

  // A conflict means our copy is stale: reload it, then report
  const fail = async (id: string, res: { message: string; statusCode: number }) => {
    if (res.statusCode === 409) await refreshPitch(id)
    setError(res.message)
    return false
  }

  const createPitch = async (channelId: string, payload: ICreatePitchRequest) => {
    setError(null)
    const res = await pitchProvider.create(channelId, payload)
    if (!res.success || !res.data) {
      setError(res.message)
      return null
    }
    await fetchPitches(filters.value)
    return res.data
  }

  const updatePitch = async (id: string, payload: IUpdatePitchRequest) => {
    setError(null)
    const res = await pitchProvider.update(id, payload)
    if (!res.success || !res.data) return fail(id, res)
    applyPitch(res.data)
    return true
  }

  const regenerateThumbnail = async (id: string, payload: IPitchThumbnailRequest) => {
    setError(null)
    const res = await pitchProvider.regenerateThumbnail(id, payload)
    if (!res.success || !res.data) return fail(id, res)
    applyPitch(res.data)
    return true
  }

  const deletePitch = async (id: string, timestamp: number) => {
    setError(null)
    const res = await pitchProvider.remove(id, timestamp)
    if (!res.success) return fail(id, res)
    remove(id)
    if (selectedPitch.value?.id === id) selectedPitch.value = null
    return true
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

  const approvePitch = async (id: string, timestamp: number, reason?: string, visuals?: IVisuals) => {
    setError(null)
    const res = await pitchProvider.approve(id, timestamp, reason, visuals)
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
    applyPitch,
    refreshPitch,
    createPitch,
    updatePitch,
    regenerateThumbnail,
    deletePitch,
  }
})
