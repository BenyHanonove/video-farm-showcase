export type PromptKey =
  | 'bible'
  | 'bibleRevision'
  | 'pitch'
  | 'pitchRevision'
  | 'research'
  | 'outline'
  | 'chapter'
  | 'review'
  | 'scenes'
  | 'metadata'
  | 'chat'

export interface IPrompt {
  key: PromptKey
  // The text in use: the owner's, or the default
  template: string
  defaultTemplate: string
  custom: boolean
  // Absent until the second save
  previous?: string
  version?: number
  // Only for an own text; sent back when saving
  timestamp?: number
}

export interface ISavePromptRequest {
  template: string
  timestamp?: number
}
