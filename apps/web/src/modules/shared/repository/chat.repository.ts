import type { AxiosInstance } from 'axios'
import { pitchesApi, productionApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type { IChatChange, IChatMessage, IChatRequest, IChatThread } from '@shared/types/IChat.types'

// The chat routes are the same under every item; `path` is the item, such as /videos/:id
class ChatRepository extends BaseRepository {
  constructor(client: AxiosInstance) {
    super(client)
  }

  thread(path: string): Promise<IApiResponse<IChatThread | null>> {
    return this.get<IChatThread | null>(`${path}/chat`, null)
  }

  send(path: string, body: IChatRequest): Promise<IApiResponse<IChatMessage | null>> {
    return this.post<IChatMessage | null, IChatRequest>(`${path}/chat`, body, null)
  }

  change(path: string, messageId: string, action: 'apply' | 'undo'): Promise<IApiResponse<IChatChange | null>> {
    return this.post<IChatChange | null>(`${path}/chat/${messageId}/${action}`, {}, null)
  }
}

export default {
  pitches: new ChatRepository(pitchesApi),
  production: new ChatRepository(productionApi),
}
