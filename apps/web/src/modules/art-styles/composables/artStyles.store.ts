import { defineStore } from 'pinia'
import { createEntityStore } from '../../../config/store/utils/createEntityStore.util'
import { artStyleProvider } from '@art-styles/providers/artStyle.provider'
import type {
  IArtStyle,
  ICreateArtStyleRequest,
  IUpdateArtStyleRequest,
} from '@art-styles/types/IArtStyle.types'

export const ArtStylesStore = defineStore('artStyles', () => {
  const { data: styles, loading, error, set, add, update, remove, setLoading, setError, reset } =
    createEntityStore<IArtStyle>((a, b) => a.name.localeCompare(b.name))

  const fetchStyles = async () => {
    setLoading(true)
    setError(null)
    const res = await artStyleProvider.list()
    setLoading(false)
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    set(res.data)
    return true
  }

  const createStyle = async (payload: ICreateArtStyleRequest) => {
    setError(null)
    const res = await artStyleProvider.create(payload)
    if (!res.success || !res.data) {
      setError(res.message)
      return false
    }
    add(res.data)
    return true
  }

  const updateStyle = async (id: string, payload: IUpdateArtStyleRequest) => {
    setError(null)
    const res = await artStyleProvider.update(id, payload)
    if (!res.success || !res.data) {
      // A conflict means our copy may be stale
      if (res.statusCode === 409) await fetchStyles()
      setError(res.message)
      return false
    }
    update(res.data)
    return true
  }

  const deleteStyle = async (id: string) => {
    setError(null)
    const res = await artStyleProvider.remove(id)
    if (!res.success) {
      setError(res.message)
      return false
    }
    remove(id)
    return true
  }

  return { styles, loading, error, reset, fetchStyles, createStyle, updateStyle, deleteStyle }
})
