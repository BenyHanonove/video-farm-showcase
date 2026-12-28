import { channelsApi } from '@shared/repository/api'
import { BaseRepository } from '@shared/repository/base.repository'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import type { IPrompt, ISavePromptRequest, PromptKey } from '@prompts/types/IPrompt.types'

// Prompts live in the channels service
class PromptRepository extends BaseRepository {
  constructor() {
    super(channelsApi)
  }

  list(): Promise<IApiResponse<IPrompt[]>> {
    return this.get<IPrompt[]>('/prompts', [])
  }

  save(key: PromptKey, payload: ISavePromptRequest): Promise<IApiResponse<IPrompt | null>> {
    return this.put<IPrompt | null, ISavePromptRequest>(`/prompts/${key}`, payload, null)
  }

  reset(key: PromptKey): Promise<IApiResponse<IPrompt | null>> {
    return this.del<IPrompt | null>(`/prompts/${key}`, null)
  }
}

export const promptRepository = new PromptRepository()
export default promptRepository
