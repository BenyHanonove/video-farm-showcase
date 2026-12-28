import { channelsApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type {
  IChannel,
  ChannelStatusAction,
  IChannelBible,
  ICreateChannelRequest,
  IModelSetting,
  ISetModelRequest,
  IUpdateChannelRequest,
  ModelStep,
} from '@channels/types/IChannel.types'

class ChannelRepository extends BaseRepository {
  constructor() {
    super(channelsApi)
  }

  list(archived = false): Promise<IApiResponse<IChannel[]>> {
    return this.get<IChannel[]>('/channels', [], archived ? { archived: true } : undefined)
  }

  update(id: string, payload: IUpdateChannelRequest): Promise<IApiResponse<IChannel | null>> {
    return this.patch<IChannel | null, IUpdateChannelRequest>(`/channels/${id}`, payload, null)
  }

  setStatus(id: string, action: ChannelStatusAction, timestamp: number): Promise<IApiResponse<IChannel | null>> {
    return this.post<IChannel | null, { timestamp: number }>(`/channels/${id}/${action}`, { timestamp }, null)
  }

  getById(id: string): Promise<IApiResponse<IChannel | null>> {
    return this.get<IChannel | null>(`/channels/${id}`, null)
  }

  create(payload: ICreateChannelRequest): Promise<IApiResponse<IChannel | null>> {
    return this.post<IChannel | null, ICreateChannelRequest>('/channels', payload, null)
  }

  generateBible(id: string, hint?: string): Promise<IApiResponse<Record<string, unknown>>> {
    const body = hint?.trim() ? { hint: hint.trim() } : {}
    return this.post<Record<string, unknown>>(`/channels/${id}/bible/generate`, body, {})
  }

  commentBible(id: string, text: string, timestamp: number): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(`/channels/${id}/bible/comment`, { text, timestamp }, {})
  }

  updateBible(id: string, bible: IChannelBible, timestamp: number): Promise<IApiResponse<IChannel | null>> {
    return this.put<IChannel | null, { bible: IChannelBible; timestamp: number }>(
      `/channels/${id}/bible`,
      { bible, timestamp },
      null,
    )
  }

  approveBible(id: string, timestamp: number): Promise<IApiResponse<IChannel | null>> {
    return this.post<IChannel | null, { timestamp: number }>(
      `/channels/${id}/bible/approve`,
      { timestamp },
      null,
    )
  }

  listModels(id: string): Promise<IApiResponse<IModelSetting[]>> {
    return this.get<IModelSetting[]>(`/channels/${id}/models`, [])
  }

  setModel(id: string, step: ModelStep, payload: ISetModelRequest): Promise<IApiResponse<IModelSetting | null>> {
    return this.put<IModelSetting | null, ISetModelRequest>(`/channels/${id}/models/${step}`, payload, null)
  }
}

export const channelRepository = new ChannelRepository()
export default channelRepository
