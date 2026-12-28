export type ChatTarget = 'pitch' | 'script' | 'thumbnail' | 'video'

export interface IChatMessage {
  id: string
  role: 'owner' | 'ai'
  target: ChatTarget
  text: string
  proposal?: Record<string, string>
  before?: Record<string, string>
  failed?: boolean
  appliedAt?: number
  revertedAt?: number
  createdAt: number
}

export interface IChatThread {
  items: IChatMessage[]
  pending: boolean
}

// `target` is sent for videos only
export interface IChatRequest {
  text: string
  target?: ChatTarget
}

// Reply of apply and undo: a pitch chat returns the pitch, a video chat says whether a picture is being drawn
export interface IChatChange {
  message: IChatMessage
  pitch?: object
  pending?: boolean
}

export type ChatApi = 'pitches' | 'production'

// The item a chat is about, and how its host follows changes to it
export interface IChatSubject {
  api: ChatApi
  path: string
  // Called after every apply or undo click; null when it was refused, so the item is read again
  onChanged: (change: IChatChange | null) => unknown
  // Reads the item again and says whether a new picture is still being drawn; null when it could not be read
  drawing?: () => Promise<boolean | null>
}
