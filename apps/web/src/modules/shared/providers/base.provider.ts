import { AxiosError } from 'axios'
import { StatusCodes } from 'http-status-codes'
import type { IApiResponse } from '@shared/types/IApiResponse.types'
import { extractErrorMessage } from '@shared/utils/extractErrorMessage.util'

// Unified provider outcome contract (bar-ops-dashboard pattern)
export interface IProviderResult<TData> {
  success: boolean
  message: string
  data: TData | null
  statusCode: number
}

// Base provider normalizing repository responses and errors into IProviderResult
export class BaseProvider {
  protected async safeCall<TData>(
    request: Promise<IApiResponse<TData>>,
    expected: StatusCodes | StatusCodes[] = StatusCodes.OK,
  ): Promise<IProviderResult<TData>> {
    try {
      const response = await request
      return this.handle(response, expected)
    } catch (error: unknown) {
      const message = extractErrorMessage(error, 'Request failed')
      const statusCode =
        error instanceof AxiosError && error.response?.status
          ? error.response.status
          : StatusCodes.INTERNAL_SERVER_ERROR
      return { success: false, message, data: null, statusCode }
    }
  }

  protected handle<TData>(
    response: IApiResponse<TData>,
    expected: StatusCodes | StatusCodes[] = StatusCodes.OK,
  ): IProviderResult<TData> {
    const allowed = Array.isArray(expected) ? expected : [expected]
    if (!allowed.includes(response.statusCode)) {
      return {
        success: false,
        message: response.message || `Unexpected status ${response.statusCode}`,
        data: null,
        statusCode: response.statusCode,
      }
    }
    return {
      success: true,
      message: response.message,
      data: response.data,
      statusCode: response.statusCode,
    }
  }
}
