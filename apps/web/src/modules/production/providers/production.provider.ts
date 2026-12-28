import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import productionRepository from '@production/repository/production.repository'
import type { ICursorPage } from '@shared/types/IApiResponse.types'
import type {
  ChangeScope,
  IBuildStarted,
  ISceneEdit,
  IScript,
  ICostsSummary,
  IRenderFleetStatus,
  IVideo,
  IVideoListFilters,
  ResumableStep,
} from '@production/types/IProduction.types'

class ProductionProvider extends BaseProvider {
  listVideos(filters?: IVideoListFilters): Promise<IProviderResult<ICursorPage<IVideo>>> {
    return this.safeCall(productionRepository.listVideos(filters), StatusCodes.OK)
  }

  getVideo(id: string): Promise<IProviderResult<IVideo | null>> {
    return this.safeCall(productionRepository.getVideo(id), StatusCodes.OK)
  }

  approveVideo(id: string, timestamp: number, reason?: string): Promise<IProviderResult<IVideo | null>> {
    return this.safeCall(productionRepository.approveVideo(id, timestamp, reason), StatusCodes.OK)
  }

  requestChanges(
    id: string,
    text: string,
    scope: ChangeScope,
    timestamp: number,
  ): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(productionRepository.requestChanges(id, text, scope, timestamp), [
      StatusCodes.OK,
      StatusCodes.ACCEPTED,
    ])
  }

  rejectVideo(id: string, timestamp: number, reason?: string): Promise<IProviderResult<IVideo | null>> {
    return this.safeCall(productionRepository.rejectVideo(id, timestamp, reason), StatusCodes.OK)
  }

  retryVideo(id: string, resumeFrom?: ResumableStep): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(productionRepository.retryVideo(id, resumeFrom), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  markPublished(id: string, youtubeVideoId: string, timestamp: number): Promise<IProviderResult<IVideo | null>> {
    return this.safeCall(productionRepository.markPublished(id, youtubeVideoId, timestamp), StatusCodes.OK)
  }

  archiveVideo(id: string): Promise<IProviderResult<Record<string, unknown>>> {
    return this.safeCall(productionRepository.archiveVideo(id), StatusCodes.ACCEPTED)
  }

  getScript(id: string): Promise<IProviderResult<IScript | null>> {
    return this.safeCall(productionRepository.getScript(id), StatusCodes.OK)
  }

  saveScript(id: string, scenes: ISceneEdit[], timestamp: number): Promise<IProviderResult<IScript | null>> {
    return this.safeCall(productionRepository.saveScript(id, scenes, timestamp), StatusCodes.OK)
  }

  approveScript(id: string, timestamp: number): Promise<IProviderResult<IBuildStarted | null>> {
    return this.safeCall(productionRepository.approveScript(id, timestamp), StatusCodes.ACCEPTED)
  }

  rewriteScript(id: string, comment: string, timestamp: number): Promise<IProviderResult<IBuildStarted | null>> {
    return this.safeCall(productionRepository.rewriteScript(id, comment, timestamp), StatusCodes.ACCEPTED)
  }

  rerender(id: string, timestamp: number): Promise<IProviderResult<IBuildStarted | null>> {
    return this.safeCall(productionRepository.rerender(id, timestamp), StatusCodes.ACCEPTED)
  }

  getCosts(params?: { channelId?: string; from?: number; to?: number }): Promise<IProviderResult<ICostsSummary>> {
    return this.safeCall(productionRepository.getCosts(params), StatusCodes.OK)
  }

  getRenderFleet(): Promise<IProviderResult<IRenderFleetStatus>> {
    return this.safeCall(productionRepository.getRenderFleet(), StatusCodes.OK)
  }
}

export const productionProvider = new ProductionProvider()
