import type { ICreatePitchRequest, IPitch, IUpdatePitchRequest } from '@pitches/types/IPitch.types'

const BRIEF_KEYS = ['hook', 'story', 'angle', 'ending'] as const

// Inputs hold text, so every field is a string; empty means not set
export interface IPitchForm {
  title: string
  hook: string
  story: string
  angle: string
  ending: string
  summary: string
  productionPrompt: string
  targetMinutes: string
  maxSecondsPerImage: string
  notes: string
}

export function toPitchForm(pitch?: IPitch | null): IPitchForm {
  return {
    title: pitch?.title ?? '',
    hook: pitch?.brief?.hook ?? '',
    story: pitch?.brief?.story ?? '',
    angle: pitch?.brief?.angle ?? '',
    ending: pitch?.brief?.ending ?? '',
    summary: pitch?.summary ?? '',
    productionPrompt: pitch?.productionPrompt ?? '',
    targetMinutes: String(pitch?.targetMinutes ?? ''),
    maxSecondsPerImage: String(pitch?.maxSecondsPerImage ?? ''),
    notes: pitch?.research?.notes ?? '',
  }
}

// Move untouched fields to the new server copy and keep what the user typed
export function mergePitchForm(form: IPitchForm, before: IPitchForm, after: IPitchForm): void {
  for (const key of Object.keys(after) as (keyof IPitchForm)[]) {
    if (form[key] === before[key]) form[key] = after[key]
  }
}

const inRange = (value: string, min: number, max: number) => {
  if (!value.trim()) return true
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max
}

// First problem that the server would refuse, or null
export function pitchFormError(form: IPitchForm, hasBrief = false): string | null {
  if (form.title.trim().length < 3) return 'The title needs at least 3 characters'
  const filled = BRIEF_KEYS.filter((key) => form[key].trim()).length
  if (filled !== BRIEF_KEYS.length && (filled > 0 || hasBrief)) return 'Fill all four parts of the brief'
  if (!inRange(form.targetMinutes, 1, 30)) return 'Length is a whole number from 1 to 30'
  if (!inRange(form.maxSecondsPerImage, 3, 30)) return 'Seconds per picture is a whole number from 3 to 30'
  return null
}

const briefOf = (form: IPitchForm) => ({
  hook: form.hook.trim(),
  story: form.story.trim(),
  angle: form.angle.trim(),
  ending: form.ending.trim(),
})

export function buildPitchCreate(form: IPitchForm): ICreatePitchRequest {
  const summary = form.summary.trim()
  const productionPrompt = form.productionPrompt.trim()
  const notes = form.notes.trim()
  return {
    title: form.title.trim(),
    ...(form.hook.trim() ? { brief: briefOf(form) } : {}),
    ...(summary ? { summary } : {}),
    ...(productionPrompt ? { productionPrompt } : {}),
    ...(form.targetMinutes.trim() ? { targetMinutes: Number(form.targetMinutes) } : {}),
    ...(form.maxSecondsPerImage.trim() ? { maxSecondsPerImage: Number(form.maxSecondsPerImage) } : {}),
    ...(notes ? { research: { origin: 'owner' as const, notes, facts: [] } } : {}),
  }
}

// Only the changed fields; null when there is nothing to save
export function buildPitchPatch(pitch: IPitch, form: IPitchForm): IUpdatePitchRequest | null {
  const saved = toPitchForm(pitch)
  const changed = (key: keyof IPitchForm) => form[key].trim() !== saved[key].trim()
  const patch: IUpdatePitchRequest = { timestamp: pitch.timestamp }
  if (changed('title')) patch.title = form.title.trim()
  if (BRIEF_KEYS.some(changed)) patch.brief = briefOf(form)
  if (changed('summary')) patch.summary = form.summary.trim() || null
  if (changed('productionPrompt')) patch.productionPrompt = form.productionPrompt.trim() || null
  if (changed('targetMinutes')) patch.targetMinutes = Number(form.targetMinutes) || null
  if (changed('maxSecondsPerImage')) patch.maxSecondsPerImage = Number(form.maxSecondsPerImage) || null
  if (changed('notes')) {
    const notes = form.notes.trim()
    // The facts have no inputs here, so keep them
    patch.research = notes ? { origin: 'owner', notes, facts: pitch.research?.facts ?? [] } : null
  }
  return Object.keys(patch).length > 1 ? patch : null
}
