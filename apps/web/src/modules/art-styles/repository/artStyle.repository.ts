import { channelsApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type {
  IArtStyle,
  ICreateArtStyleRequest,
  IUpdateArtStyleRequest,
} from '@art-styles/types/IArtStyle.types'

// Art styles live in the channels service
class ArtStyleRepository extends BaseRepository {
  constructor() {
    super(channelsApi)
  }

  list(): Promise<IApiResponse<IArtStyle[]>> {
    return this.get<IArtStyle[]>('/art-styles', [])
  }

  create(payload: ICreateArtStyleRequest): Promise<IApiResponse<IArtStyle | null>> {
    return this.post<IArtStyle | null, ICreateArtStyleRequest>('/art-styles', payload, null)
  }

  update(id: string, payload: IUpdateArtStyleRequest): Promise<IApiResponse<IArtStyle | null>> {
    return this.patch<IArtStyle | null, IUpdateArtStyleRequest>(`/art-styles/${id}`, payload, null)
  }

  remove(id: string): Promise<IApiResponse<null>> {
    return this.del<null>(`/art-styles/${id}`, null)
  }
}

export const artStyleRepository = new ArtStyleRepository()
export default artStyleRepository
