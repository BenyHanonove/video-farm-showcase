import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import settingsRepository from '@settings/repository/settings.repository'
import type {
  ICatalogModel,
  IGlobalModelSetting,
  IKeyStatus,
  ISaveCatalogModelRequest,
  ISelectUserModelsRequest,
  IUserSettings,
} from '@settings/types/ISettings.types'

class SettingsProvider extends BaseProvider {
  getKeyStatus(): Promise<IProviderResult<IKeyStatus>> {
    return this.safeCall(settingsRepository.getKeyStatus(), StatusCodes.OK)
  }

  saveKey(apiKey: string): Promise<IProviderResult<{ hasOpenRouterKey: true } | null>> {
    return this.safeCall(settingsRepository.saveKey(apiKey), StatusCodes.OK)
  }

  deleteKey(): Promise<IProviderResult<{ hasOpenRouterKey: false } | null>> {
    return this.safeCall(settingsRepository.deleteKey(), StatusCodes.OK)
  }

  getUserModels(): Promise<IProviderResult<IUserSettings | null>> {
    return this.safeCall(settingsRepository.getUserModels(), StatusCodes.OK)
  }

  selectUserModels(payload: ISelectUserModelsRequest): Promise<IProviderResult<IUserSettings | null>> {
    return this.safeCall(settingsRepository.selectUserModels(payload), StatusCodes.OK)
  }

  listGlobalModels(): Promise<IProviderResult<IGlobalModelSetting[]>> {
    return this.safeCall(settingsRepository.listGlobalModels(), StatusCodes.OK)
  }

  listCatalog(): Promise<IProviderResult<ICatalogModel[]>> {
    return this.safeCall(settingsRepository.listCatalog(), StatusCodes.OK)
  }

  saveCatalogModel(payload: ISaveCatalogModelRequest): Promise<IProviderResult<ICatalogModel | null>> {
    return this.safeCall(settingsRepository.saveCatalogModel(payload), [StatusCodes.OK, StatusCodes.CREATED])
  }
}

export const settingsProvider = new SettingsProvider()
