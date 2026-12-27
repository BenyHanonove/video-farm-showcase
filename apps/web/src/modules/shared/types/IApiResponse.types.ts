// Raw HTTP envelope returned by all four Video Farm services
export interface IRawResponse<TData> {
  message: string
  data: TData | null
}

// Normalized repository response passed to providers
export interface IApiResponse<TData> {
  data: TData
  statusCode: number
  message: string
}

// Cursor-paginated list payload returned by pitches and production endpoints
export interface ICursorPage<TItem> {
  items: TItem[]
  nextCursor?: string
}
