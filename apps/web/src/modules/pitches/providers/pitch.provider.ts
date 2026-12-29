import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import pitchRepository from '@pitches/repository/pitch.repository'
import type { ICursorPage } from '@shared/types/IApiResponse.types'
import type {
  IBatchPitchOutcome,
  IBatchPitchesRequest,
  ICreatePitchRequest,
  IPitchThumbnailRequest,
  IUpdatePitchRequest,
  IGeneratePitchesRequest,
  IPitch,
  IPitchListFilters,
  IVisuals,
} from '@pitches/types/IPitch.types'

class PitchProvider extends BaseProvider {
  list(filters?: IPitchListFilters): Promise<IProviderResult<ICursorPage<IPitch>>> {
    return this.safeCall(pitchRepository.list(filters), StatusCodes.OK)
  }

  getById(id: string): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.getById(id), StatusCodes.OK)
  }

  generate(channelId: string, payload: IGeneratePitchesRequest): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(pitchRepository.generate(channelId, payload), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  create(channelId: string, payload: ICreatePitchRequest): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.create(channelId, payload), StatusCodes.CREATED)
  }

  update(id: string, payload: IUpdatePitchRequest): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.update(id, payload), StatusCodes.OK)
  }

  remove(id: string, timestamp: number): Promise<IProviderResult<null>> {
    return this.safeCall(pitchRepository.remove(id, timestamp), StatusCodes.OK)
  }

  regenerateThumbnail(id: string, payload: IPitchThumbnailRequest): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.regenerateThumbnail(id, payload), StatusCodes.ACCEPTED)
  }

  comment(id: string, text: string, timestamp: number): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(pitchRepository.comment(id, text, timestamp), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  approve(
    id: string,
    timestamp: number,
    reason?: string,
    visuals?: IVisuals,
  ): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.approve(id, timestamp, reason, visuals), StatusCodes.OK)
  }

  reject(id: string, timestamp: number, reason?: string): Promise<IProviderResult<IPitch | null>> {
    return this.safeCall(pitchRepository.reject(id, timestamp, reason), StatusCodes.OK)
  }

  batch(payload: IBatchPitchesRequest): Promise<IProviderResult<IBatchPitchOutcome[]>> {
    return this.safeCall(pitchRepository.batch(payload), StatusCodes.OK)
  }
}

export const pitchProvider = new PitchProvider()
