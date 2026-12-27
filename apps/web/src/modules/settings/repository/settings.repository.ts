import { channelsApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type {
  ICatalogModel,
  IGlobalModelSetting,
  IKeyStatus,
  ISaveCatalogModelRequest,
  ISelectUserModelsRequest,
  IUserSettings,
} from '@settings/types/ISettings.types'

class SettingsRepository extends BaseRepository {
  constructor() {
    super(channelsApi)
  }

  getKeyStatus(): Promise<IApiResponse<IKeyStatus>> {
    return this.get<IKeyStatus>('/me/openrouter-key', { configured: false })
  }

  saveKey(apiKey: string): Promise<IApiResponse<{ hasOpenRouterKey: true } | null>> {
    return this.put<{ hasOpenRouterKey: true } | null, { apiKey: string }>(
      '/me/openrouter-key',
      { apiKey },
      null,
    )
  }

  deleteKey(): Promise<IApiResponse<{ hasOpenRouterKey: false } | null>> {
    return this.del<{ hasOpenRouterKey: false } | null>('/me/openrouter-key', null)
  }

  getUserModels(): Promise<IApiResponse<IUserSettings | null>> {
    return this.get<IUserSettings | null>('/me/models', null)
  }

  selectUserModels(payload: ISelectUserModelsRequest): Promise<IApiResponse<IUserSettings | null>> {
    return this.put<IUserSettings | null, ISelectUserModelsRequest>('/me/models', payload, null)
  }

  listGlobalModels(): Promise<IApiResponse<IGlobalModelSetting[]>> {
    return this.get<IGlobalModelSetting[]>('/models', [])
  }

  listCatalog(): Promise<IApiResponse<ICatalogModel[]>> {
    return this.get<ICatalogModel[]>('/models/catalog', [])
  }

  saveCatalogModel(payload: ISaveCatalogModelRequest): Promise<IApiResponse<ICatalogModel | null>> {
    return this.post<ICatalogModel | null, ISaveCatalogModelRequest>('/models/catalog', payload, null)
  }
}

export const settingsRepository = new SettingsRepository()
export default settingsRepository
