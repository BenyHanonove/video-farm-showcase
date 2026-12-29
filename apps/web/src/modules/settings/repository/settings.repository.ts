import { channelsApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type {
  IAuthorizeDriveRequest,
  ICatalogModel,
  ICompleteDriveRequest,
  IDriveStatus,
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

  getDriveStatus(): Promise<IApiResponse<IDriveStatus | null>> {
    return this.get<IDriveStatus | null>('/me/drive', null)
  }

  authorizeDrive(payload: IAuthorizeDriveRequest): Promise<IApiResponse<{ consentUrl: string } | null>> {
    return this.post<{ consentUrl: string } | null, IAuthorizeDriveRequest>('/me/drive/authorize', payload, null)
  }

  completeDrive(payload: ICompleteDriveRequest): Promise<IApiResponse<{ connected: true; connectedAt: number } | null>> {
    return this.post<{ connected: true; connectedAt: number } | null, ICompleteDriveRequest>(
      '/me/drive/complete',
      payload,
      null,
    )
  }

  disconnectDrive(): Promise<IApiResponse<{ connected: false } | null>> {
    return this.del<{ connected: false } | null>('/me/drive', null)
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
