import type { AxiosInstance, AxiosResponse } from 'axios'
import type { IApiResponse, IRawResponse } from '@shared/types/IApiResponse.types'

export type QueryParamValue = string | number | boolean | undefined
export type QueryParams = Record<string, QueryParamValue>

// Base repository wrapping axios calls and the Video Farm { message, data } envelope
export class BaseRepository {
  constructor(protected readonly client: AxiosInstance) {}

  protected wrap<TData>(response: AxiosResponse<IRawResponse<TData>>, fallback: TData): IApiResponse<TData> {
    const body = response.data
    return {
      data: body?.data ?? fallback,
      statusCode: response.status,
      message: body?.message ?? '',
    }
  }

  protected async get<TData>(path: string, fallback: TData, params?: QueryParams): Promise<IApiResponse<TData>> {
    const response = await this.client.get<IRawResponse<TData>>(path, { params })
    return this.wrap(response, fallback)
  }

  protected async post<TData, TBody = Record<string, unknown>>(
    path: string,
    body: TBody,
    fallback: TData,
  ): Promise<IApiResponse<TData>> {
    const response = await this.client.post<IRawResponse<TData>>(path, body)
    return this.wrap(response, fallback)
  }

  protected async put<TData, TBody = Record<string, unknown>>(
    path: string,
    body: TBody,
    fallback: TData,
  ): Promise<IApiResponse<TData>> {
    const response = await this.client.put<IRawResponse<TData>>(path, body)
    return this.wrap(response, fallback)
  }

  protected async patch<TData, TBody = Record<string, unknown>>(
    path: string,
    body: TBody,
    fallback: TData,
  ): Promise<IApiResponse<TData>> {
    const response = await this.client.patch<IRawResponse<TData>>(path, body)
    return this.wrap(response, fallback)
  }

  protected async del<TData>(path: string, fallback: TData): Promise<IApiResponse<TData>> {
    const response = await this.client.delete<IRawResponse<TData>>(path)
    return this.wrap(response, fallback)
  }
}
