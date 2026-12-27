import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { createEntityStore } from '../../../config/store/utils/createEntityStore.util'
import { channelProvider } from '@channels/providers/channel.provider'
import type {
  IChannel,
  IChannelBible,
  ICreateChannelRequest,
  IModelSetting,
  ISetModelRequest,
  ModelStep,
} from '@channels/types/IChannel.types'

export const ChannelsStore = defineStore('channels', () => {
  const { data: channels, loading, error, set, add, update, get, setLoading, setError, reset } =
    createEntityStore<IChannel>((a, b) => b.createdAt - a.createdAt)

  const selectedChannel = ref<IChannel | null>(null)
  const channelModels = ref<IModelSetting[]>([])
  const searchQuery = ref('')
  const loadingDetail = ref(false)
  const loadingModels = ref(false)

  const filteredChannels = computed(() => {
    const q = searchQuery.value.trim().toLowerCase()
    if (!q) return channels.value
    return channels.value.filter(
      (c) => c.name.toLowerCase().includes(q) || c.nicheSeed.toLowerCase().includes(q),
    )
  })

  const fetchChannels = async () => {
    setLoading(true)
    setError(null)
    const res = await channelProvider.list()
    setLoading(false)
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    set(res.data)
    return true
  }

  const fetchChannel = async (id: string) => {
    loadingDetail.value = true
    setError(null)
    const res = await channelProvider.getById(id)
    loadingDetail.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return null
    }
    selectedChannel.value = res.data
    update(res.data)
    return res.data
  }

  const createChannel = async (payload: ICreateChannelRequest) => {
    setLoading(true)
    setError(null)
    const res = await channelProvider.create(payload)
    setLoading(false)
    if (!res.success || !res.data) {
      setError(res.message)
      return null
    }
    add(res.data)
    return res.data
  }

  const generateBible = async (id: string, hint?: string) => {
    setError(null)
    const res = await channelProvider.generateBible(id, hint)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchChannel(id)
    return true
  }

  const commentBible = async (id: string, text: string, timestamp: number) => {
    setError(null)
    const res = await channelProvider.commentBible(id, text, timestamp)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchChannel(id)
    return true
  }

  const updateBible = async (id: string, bible: IChannelBible, timestamp: number) => {
    setError(null)
    const res = await channelProvider.updateBible(id, bible, timestamp)
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    selectedChannel.value = res.data
    update(res.data)
    return true
  }

  const approveBible = async (id: string, timestamp: number) => {
    setError(null)
    const res = await channelProvider.approveBible(id, timestamp)
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    selectedChannel.value = res.data
    update(res.data)
    return true
  }

  const fetchChannelModels = async (id: string) => {
    loadingModels.value = true
    setError(null)
    const res = await channelProvider.listModels(id)
    loadingModels.value = false
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    channelModels.value = res.data
    return true
  }

  const setChannelModel = async (id: string, step: ModelStep, payload: ISetModelRequest) => {
    setError(null)
    const res = await channelProvider.setModel(id, step, payload)
    if (!res.success) {
      setError(res.message)
      return false
    }
    await fetchChannelModels(id)
    return true
  }

  return {
    channels,
    selectedChannel,
    channelModels,
    searchQuery,
    filteredChannels,
    loading,
    loadingDetail,
    loadingModels,
    error,
    get,
    reset,
    fetchChannels,
    fetchChannel,
    createChannel,
    generateBible,
    commentBible,
    updateBible,
    approveBible,
    fetchChannelModels,
    setChannelModel,
  }
})
