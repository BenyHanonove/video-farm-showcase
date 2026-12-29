import type { IModelSetting } from '@channels/types/IChannel.types'

export const MODEL_CAPABILITIES = ['text', 'image', 'speech', 'video'] as const
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number]

export type IKeyStatus =
  | { configured: false }
  | {
      configured: true
      usageUsd: number
      limitUsd: number | null
      remainingUsd: number | null
    }

export interface IUserSettings {
  textModelId?: string
  imageModelId?: string
  speechModelId?: string
  speechVoice?: string
  videoModelId?: string
  hasOpenRouterKey: boolean
  updatedAt?: number
}

export interface ISelectUserModelsRequest {
  textModelId?: string
  imageModelId?: string
  speechModelId?: string
  videoModelId?: string
  speechVoice?: string
}

export interface ICatalogModel {
  modelId: string
  name: string
  capability: ModelCapability
  enabled: boolean
  createdAt: number
}

export interface ISaveCatalogModelRequest {
  modelId: string
  capability: ModelCapability
  name?: string
  enabled?: boolean
}

export interface IDriveStatus {
  connected: boolean
  connectedAt?: number
  hasClientId: boolean
}

export interface IAuthorizeDriveRequest {
  redirectUri: string
  clientId?: string
  clientSecret?: string
}

export interface ICompleteDriveRequest {
  code: string
  state: string
}

export type IGlobalModelSetting = IModelSetting
