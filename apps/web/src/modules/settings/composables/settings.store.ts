import { defineStore } from 'pinia'
import { ref } from 'vue'
import { settingsProvider } from '@settings/providers/settings.provider'
import type {
  ICatalogModel,
  IGlobalModelSetting,
  IKeyStatus,
  ISaveCatalogModelRequest,
  ISelectUserModelsRequest,
  IUserSettings,
} from '@settings/types/ISettings.types'

export const SettingsStore = defineStore('settings', () => {
  const keyStatus = ref<IKeyStatus>({ configured: false })
  const userSettings = ref<IUserSettings | null>(null)
  const globalModels = ref<IGlobalModelSetting[]>([])
  const catalog = ref<ICatalogModel[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const fetchAll = async () => {
    loading.value = true
    error.value = null
    const [keyRes, userRes, globalRes, catalogRes] = await Promise.all([
      settingsProvider.getKeyStatus(),
      settingsProvider.getUserModels(),
      settingsProvider.listGlobalModels(),
      settingsProvider.listCatalog(),
    ])
    loading.value = false

    if (keyRes.success && keyRes.data) keyStatus.value = keyRes.data
    if (userRes.success && userRes.data) userSettings.value = userRes.data
    if (globalRes.success && globalRes.data) globalModels.value = globalRes.data
    if (catalogRes.success && catalogRes.data) catalog.value = catalogRes.data

    const firstFailure = [keyRes, userRes, globalRes, catalogRes].find((r) => !r.success)
    if (firstFailure) error.value = firstFailure.message
  }

  // Raw apiKey is never stored in Pinia state or browser storage
  const saveOpenRouterKey = async (apiKey: string) => {
    error.value = null
    const res = await settingsProvider.saveKey(apiKey)
    if (!res.success) {
      error.value = res.message
      return false
    }
    const statusRes = await settingsProvider.getKeyStatus()
    if (statusRes.success && statusRes.data) keyStatus.value = statusRes.data
    return true
  }

  const deleteOpenRouterKey = async () => {
    error.value = null
    const res = await settingsProvider.deleteKey()
    if (!res.success) {
      error.value = res.message
      return false
    }
    keyStatus.value = { configured: false }
    return true
  }

  const saveUserModels = async (payload: ISelectUserModelsRequest) => {
    error.value = null
    const res = await settingsProvider.selectUserModels(payload)
    if (!res.success || !res.data) {
      error.value = res.message
      return false
    }
    userSettings.value = res.data
    return true
  }

  const saveCatalogModel = async (payload: ISaveCatalogModelRequest) => {
    error.value = null
    const res = await settingsProvider.saveCatalogModel(payload)
    if (!res.success) {
      error.value = res.message
      return false
    }
    const catalogRes = await settingsProvider.listCatalog()
    if (catalogRes.success && catalogRes.data) catalog.value = catalogRes.data
    return true
  }

  return {
    keyStatus,
    userSettings,
    globalModels,
    catalog,
    loading,
    error,
    fetchAll,
    saveOpenRouterKey,
    deleteOpenRouterKey,
    saveUserModels,
    saveCatalogModel,
  }
})
