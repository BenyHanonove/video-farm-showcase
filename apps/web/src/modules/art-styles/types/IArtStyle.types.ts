export const ASPECT_RATIOS = ['16:9', '9:16', '1:1'] as const
export type AspectRatio = (typeof ASPECT_RATIOS)[number]

export interface IArtStyle {
  id: string
  name: string
  basePrompt: string
  negativePrompt?: string
  palette: string[]
  aspectRatio: AspectRatio
  createdAt: number
  timestamp: number
}

export interface ICreateArtStyleRequest {
  name: string
  basePrompt: string
  negativePrompt?: string
  palette?: string[]
  aspectRatio?: AspectRatio
}

// A null negativePrompt clears it
export interface IUpdateArtStyleRequest {
  name?: string
  basePrompt?: string
  negativePrompt?: string | null
  palette?: string[]
  aspectRatio?: AspectRatio
  timestamp: number
}
