import { ref, type Ref } from 'vue'

// Entity record with a string id
export interface IIdentifiable {
  id: string
}

// Reusable reactive collection state helper for Pinia entity stores (bar-ops-dashboard pattern)
export function createEntityStore<TEntity extends IIdentifiable>(
  sortFn?: (a: TEntity, b: TEntity) => number,
) {
  const data = ref<TEntity[]>([]) as Ref<TEntity[]>
  const loading = ref(false)
  const error = ref<string | null>(null)

  const sortItems = (items: TEntity[]): TEntity[] => {
    return sortFn ? [...items].sort(sortFn) : items
  }

  const set = (items: TEntity[]) => {
    data.value = sortItems(items)
  }

  const append = (items: TEntity[]) => {
    const map = new Map<string, TEntity>()
    for (const item of data.value) map.set(item.id, item)
    for (const item of items) map.set(item.id, item)
    data.value = sortItems(Array.from(map.values()))
  }

  const add = (item: TEntity) => {
    const exists = data.value.some((entry) => entry.id === item.id)
    if (exists) {
      update(item)
      return
    }
    data.value = sortItems([item, ...data.value])
  }

  const update = (item: TEntity) => {
    const idx = data.value.findIndex((entry) => entry.id === item.id)
    if (idx === -1) {
      data.value = sortItems([item, ...data.value])
      return
    }
    const next = [...data.value]
    next[idx] = item
    data.value = sortItems(next)
  }

  const remove = (id: string) => {
    data.value = data.value.filter((entry) => entry.id !== id)
  }

  const get = (id: string): TEntity | undefined => {
    return data.value.find((entry) => entry.id === id)
  }

  const setLoading = (value: boolean) => {
    loading.value = value
  }

  const setError = (value: string | null) => {
    error.value = value
  }

  const reset = () => {
    data.value = []
    loading.value = false
    error.value = null
  }

  return {
    data,
    loading,
    error,
    set,
    append,
    add,
    update,
    remove,
    get,
    setLoading,
    setError,
    reset,
  }
}
