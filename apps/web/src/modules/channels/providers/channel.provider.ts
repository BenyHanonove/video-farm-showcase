import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import channelRepository from '@channels/repository/channel.repository'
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

class ChannelProvider extends BaseProvider {
  list(archived = false): Promise<IProviderResult<IChannel[]>> {
    return this.safeCall(channelRepository.list(archived), StatusCodes.OK)
  }

  update(id: string, payload: IUpdateChannelRequest): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.update(id, payload), StatusCodes.OK)
  }

  setStatus(id: string, action: ChannelStatusAction, timestamp: number): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.setStatus(id, action, timestamp), StatusCodes.OK)
  }

  getById(id: string): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.getById(id), StatusCodes.OK)
  }

  create(payload: ICreateChannelRequest): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.create(payload), StatusCodes.CREATED)
  }

  generateBible(id: string, hint?: string): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(channelRepository.generateBible(id, hint), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  commentBible(id: string, text: string, timestamp: number): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(channelRepository.commentBible(id, text, timestamp), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  updateBible(id: string, bible: IChannelBible, timestamp: number): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.updateBible(id, bible, timestamp), StatusCodes.OK)
  }

  approveBible(id: string, timestamp: number): Promise<IProviderResult<IChannel | null>> {
    return this.safeCall(channelRepository.approveBible(id, timestamp), StatusCodes.OK)
  }

  listModels(id: string): Promise<IProviderResult<IModelSetting[]>> {
    return this.safeCall(channelRepository.listModels(id), StatusCodes.OK)
  }

  setModel(id: string, step: ModelStep, payload: ISetModelRequest): Promise<IProviderResult<IModelSetting | null>> {
    return this.safeCall(channelRepository.setModel(id, step, payload), StatusCodes.OK)
  }
}

export const channelProvider = new ChannelProvider()
