export interface IArtStyle {
  id: string
  name: string
  basePrompt: string
  negativePrompt?: string
  createdAt: number
  timestamp: number
}

export interface ICreateArtStyleRequest {
  name: string
  basePrompt: string
  negativePrompt?: string
}

// A null negativePrompt clears it
export interface IUpdateArtStyleRequest {
  name?: string
  basePrompt?: string
  negativePrompt?: string | null
  timestamp: number
}
