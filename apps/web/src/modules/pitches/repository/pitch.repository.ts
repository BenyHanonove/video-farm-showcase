import { pitchesApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse, ICursorPage } from '@shared/types/IApiResponse.types'
import type {
  IBatchPitchOutcome,
  IBatchPitchesRequest,
  IGeneratePitchesRequest,
  IPitch,
  IPitchListFilters,
} from '@pitches/types/IPitch.types'

class PitchRepository extends BaseRepository {
  constructor() {
    super(pitchesApi)
  }

  list(filters?: IPitchListFilters): Promise<IApiResponse<ICursorPage<IPitch>>> {
    return this.get<ICursorPage<IPitch>>(
      '/pitches',
      { items: [] },
      {
        channelId: filters?.channelId,
        status: filters?.status,
        limit: filters?.limit,
        cursor: filters?.cursor,
      },
    )
  }

  getById(id: string): Promise<IApiResponse<IPitch | null>> {
    return this.get<IPitch | null>(`/pitches/${id}`, null)
  }

  generate(channelId: string, payload: IGeneratePitchesRequest): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>, IGeneratePitchesRequest>(
      `/channels/${channelId}/pitches/generate`,
      payload,
      {},
    )
  }

  comment(id: string, text: string, timestamp: number): Promise<IApiResponse<Record<string, unknown>>> {
    return this.post<Record<string, unknown>>(`/pitches/${id}/comment`, { text, timestamp }, {})
  }

  approve(id: string, timestamp: number, reason?: string): Promise<IApiResponse<IPitch | null>> {
    const body = reason?.trim() ? { timestamp, reason: reason.trim() } : { timestamp }
    return this.post<IPitch | null>(`/pitches/${id}/approve`, body, null)
  }

  reject(id: string, timestamp: number, reason?: string): Promise<IApiResponse<IPitch | null>> {
    const body = reason?.trim() ? { timestamp, reason: reason.trim() } : { timestamp }
    return this.post<IPitch | null>(`/pitches/${id}/reject`, body, null)
  }

  batch(payload: IBatchPitchesRequest): Promise<IApiResponse<IBatchPitchOutcome[]>> {
    return this.post<IBatchPitchOutcome[], IBatchPitchesRequest>('/pitches/batch', payload, [])
  }
}

export const pitchRepository = new PitchRepository()
export default pitchRepository
