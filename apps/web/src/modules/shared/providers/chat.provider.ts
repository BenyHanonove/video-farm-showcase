import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import chatRepositories from '@shared/repository/chat.repository'
import type { ChatApi, IChatChange, IChatMessage, IChatRequest, IChatThread } from '@shared/types/IChat.types'

class ChatProvider extends BaseProvider {
  getThread(api: ChatApi, path: string): Promise<IProviderResult<IChatThread | null>> {
    return this.safeCall(chatRepositories[api].thread(path), StatusCodes.OK)
  }

  send(api: ChatApi, path: string, body: IChatRequest): Promise<IProviderResult<IChatMessage | null>> {
    return this.safeCall(chatRepositories[api].send(path, body), StatusCodes.ACCEPTED)
  }

  // A new thumbnail is drawn in a job, so apply may answer 202
  apply(api: ChatApi, path: string, messageId: string): Promise<IProviderResult<IChatChange | null>> {
    return this.safeCall(chatRepositories[api].change(path, messageId, 'apply'), [StatusCodes.OK, StatusCodes.ACCEPTED])
  }

  undo(api: ChatApi, path: string, messageId: string): Promise<IProviderResult<IChatChange | null>> {
    return this.safeCall(chatRepositories[api].change(path, messageId, 'undo'), StatusCodes.OK)
  }
}

export const chatProvider = new ChatProvider()
