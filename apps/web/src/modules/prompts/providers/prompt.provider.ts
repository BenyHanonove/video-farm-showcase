import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import promptRepository from '@prompts/repository/prompt.repository'
import type { IPrompt, ISavePromptRequest, PromptKey } from '@prompts/types/IPrompt.types'

class PromptProvider extends BaseProvider {
  list(): Promise<IProviderResult<IPrompt[]>> {
    return this.safeCall(promptRepository.list(), StatusCodes.OK)
  }

  save(key: PromptKey, payload: ISavePromptRequest): Promise<IProviderResult<IPrompt | null>> {
    return this.safeCall(promptRepository.save(key, payload), StatusCodes.OK)
  }

  reset(key: PromptKey): Promise<IProviderResult<IPrompt | null>> {
    return this.safeCall(promptRepository.reset(key), StatusCodes.OK)
  }
}

export const promptProvider = new PromptProvider()
