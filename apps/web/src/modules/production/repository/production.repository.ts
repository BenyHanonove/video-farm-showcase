import { productionApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse, ICursorPage } from '@shared/types/IApiResponse.types'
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

class ProductionRepository extends BaseRepository {
  constructor() {
    super(productionApi)
  }

  listVideos(filters?: IVideoListFilters): Promise<IApiResponse<ICursorPage<IVideo>>> {
    return this.get<ICursorPage<IVideo>>(
      '/videos',
      { items: [] },
      {
        channelId: filters?.channelId,
        status: filters?.status,
        limit: filters?.limit,
        cursor: filters?.cursor,
      },
    )
  }

  getVideo(id: string): Promise<IApiResponse<IVideo | null>> {
    return this.get<IVideo | null>(`/videos/${id}`, null)
  }

  approveVideo(id: string, timestamp: number, reason?: string): Promise<IApiResponse<IVideo | null>> {
    const body = reason?.trim() ? { timestamp, reason: reason.trim() } : { timestamp }
    return this.post<IVideo | null>(`/videos/${id}/approve`, body, null)
  }

  requestChanges(
    id: string,
    text: string,
    scope: ChangeScope,
    timestamp: number,
  ): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(`/videos/${id}/changes`, { text, scope, timestamp }, {})
  }

  rejectVideo(id: string, timestamp: number, reason?: string): Promise<IApiResponse<IVideo | null>> {
    const body = reason?.trim() ? { timestamp, reason: reason.trim() } : { timestamp }
    return this.post<IVideo | null>(`/videos/${id}/reject`, body, null)
  }

  retryVideo(id: string, resumeFrom?: ResumableStep): Promise<IApiResponse<Record<string, unknown>>> {
    const body = resumeFrom ? { resumeFrom } : {}
    return this.post<Record<string, unknown>>(`/videos/${id}/retry`, body, {})
  }

  markPublished(id: string, youtubeVideoId: string, timestamp: number): Promise<IApiResponse<IVideo | null>> {
    return this.post<IVideo | null>(`/videos/${id}/mark-published`, { youtubeVideoId, timestamp }, null)
  }

  archiveVideo(id: string): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(`/videos/${id}/archive`, {}, {})
  }

  getScript(id: string): Promise<IApiResponse<IScript | null>> {
    return this.get<IScript | null>(`/videos/${id}/script`, null)
  }

  saveScript(id: string, scenes: ISceneEdit[], timestamp: number): Promise<IApiResponse<IScript | null>> {
    return this.put<IScript | null>(`/videos/${id}/script`, { scenes, timestamp }, null)
  }

  approveScript(id: string, timestamp: number): Promise<IApiResponse<IBuildStarted | null>> {
    return this.post<IBuildStarted | null>(`/videos/${id}/script/approve`, { timestamp }, null)
  }

  rewriteScript(id: string, comment: string, timestamp: number): Promise<IApiResponse<IBuildStarted | null>> {
    return this.post<IBuildStarted | null>(`/videos/${id}/script/rewrite`, { comment, timestamp }, null)
  }

  rerender(id: string, timestamp: number): Promise<IApiResponse<IBuildStarted | null>> {
    return this.post<IBuildStarted | null>(`/videos/${id}/rerender`, { timestamp }, null)
  }

  getCosts(params?: { channelId?: string; from?: number; to?: number }): Promise<IApiResponse<ICostsSummary>> {
    return this.get<ICostsSummary>(
      '/costs',
      { totalUsd: 0, byStep: {}, byModel: {} },
      {
        channelId: params?.channelId,
        from: params?.from,
        to: params?.to,
      },
    )
  }

  getRenderFleet(): Promise<IApiResponse<IRenderFleetStatus>> {
    return this.get<IRenderFleetStatus>('/render/fleet', {
      queueDepth: 0,
      running: 0,
      jobs: { queued: 0, running: 0 },
    })
  }
}

export const productionRepository = new ProductionRepository()
export default productionRepository
