import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { StatusCodes } from 'http-status-codes'
import { ProductionStore } from '@production/composables/production.store'
import { productionProvider } from '@production/providers/production.provider'
import type { ISceneEdit, IScript, IScriptScene } from '@production/types/IProduction.types'

export const MAX_SCENES = 120
export const MAX_SCENE_WORDS = 60

// One scene as the form holds it; `key` identifies the row while scenes are added and removed
export interface ISceneRow {
  key: number
  no?: number
  chapter?: number
  speech: string
  picture: string
  overlayText: string
  pause: boolean
  visual: IScriptScene['visual']
  visualPrompt: string
  estSeconds?: number
}

const toEdit = (scene: ISceneRow | IScriptScene): ISceneEdit => ({
  ...(scene.no !== undefined ? { no: scene.no } : {}),
  speech: scene.speech,
  ...(scene.picture?.trim() ? { picture: scene.picture } : {}),
  overlayText: scene.overlayText,
  pause: scene.pause,
})

const fingerprint = (scenes: (ISceneRow | IScriptScene)[]) => JSON.stringify(scenes.map(toEdit))

export const ScriptStore = defineStore('script-review', () => {
  const production = ProductionStore()

  // `script.scenes` is what the rows were made from
  const script = ref<IScript | null>(null)
  const rows = ref<ISceneRow[]>([])
  // A newer saved version that differs from the one the unsaved edits started from
  const incoming = ref<IScript | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)
  let requestedId = ''
  let nextKey = 0

  const dirty = computed(
    () => script.value !== null && fingerprint(rows.value) !== fingerprint(script.value.scenes),
  )
  const outdated = computed(() => incoming.value !== null)
  const editable = computed(() => script.value?.editable === true)
  const waiting = computed(() => script.value?.status === 'awaiting_script_approval')

  // What stops each row from being saved, by row index
  const problems = computed(() => {
    const saved = new Map(script.value?.scenes.map((scene) => [scene.no, scene.speech]))
    return rows.value.map((row) => {
      const speech = row.speech.trim()
      if (!speech) return 'Narration is required'
      const words = speech.split(/\s+/).length
      const changed = row.no === undefined || speech !== saved.get(row.no)
      if (changed && words > MAX_SCENE_WORDS) return `${words} words; the most is ${MAX_SCENE_WORDS} words`
      if (row.no === undefined && !row.picture.trim()) return 'A new scene needs a picture description'
      return ''
    })
  })

  const canSave = computed(
    () => editable.value && dirty.value && !outdated.value && !busy.value && problems.value.every((p) => !p),
  )
  const canApprove = computed(() => waiting.value && !dirty.value && !busy.value)

  const reseed = (next: IScript) => {
    script.value = next
    incoming.value = null
    rows.value = next.scenes.map((scene) => ({
      ...scene,
      key: ++nextKey,
      picture: scene.picture ?? '',
    }))
  }

  // A reload never overwrites unsaved edits
  const apply = (next: IScript) => {
    const current = script.value
    if (!current || current.videoId !== next.videoId || !dirty.value) return reseed(next)
    if (fingerprint(current.scenes) === fingerprint(next.scenes)) {
      script.value = next
      incoming.value = null
      return
    }
    script.value = { ...next, scenes: current.scenes }
    incoming.value = next
  }

  const load = async (id: string) => {
    requestedId = id
    if (script.value && script.value.videoId !== id) {
      script.value = null
      incoming.value = null
      rows.value = []
    }
    loading.value = true
    error.value = null
    const res = await productionProvider.getScript(id)
    if (requestedId !== id) return
    loading.value = false
    if (!res.success || !res.data) {
      error.value = res.message
      return
    }
    apply(res.data)
  }

  // Video status first, so that a finished rewrite is read with its new script
  const refresh = async (id: string) => {
    const video = await production.fetchVideo(id)
    await load(id)
    return video
  }

  const discard = () => {
    const source = incoming.value ?? script.value
    if (source) reseed(source)
  }

  const insert = (index: number) => {
    if (rows.value.length >= MAX_SCENES) return
    rows.value.splice(index, 0, {
      key: ++nextKey,
      chapter: (rows.value[index - 1] ?? rows.value[index])?.chapter,
      speech: '',
      picture: '',
      overlayText: '',
      pause: false,
      visual: 'image',
      visualPrompt: '',
    })
  }

  const remove = (index: number) => {
    if (rows.value.length > 1) rows.value.splice(index, 1)
  }

  // A conflict means the server moved on: read it again, then report why
  const failed = async (res: { message: string; statusCode: number }, id: string) => {
    if (res.statusCode === StatusCodes.CONFLICT) await refresh(id)
    error.value = res.message
    return false
  }

  const save = async () => {
    const current = script.value
    if (!current || !canSave.value) return false
    busy.value = true
    error.value = null
    try {
      const res = await productionProvider.saveScript(current.videoId, rows.value.map(toEdit), current.timestamp)
      if (!res.success || !res.data) return await failed(res, current.videoId)
      reseed(res.data)
      return true
    } finally {
      busy.value = false
    }
  }

  const approve = async () => {
    const current = script.value
    if (!current || !canApprove.value) return false
    busy.value = true
    error.value = null
    try {
      const res = await productionProvider.approveScript(current.videoId, current.timestamp)
      if (!res.success) return await failed(res, current.videoId)
      await refresh(current.videoId)
      return true
    } finally {
      busy.value = false
    }
  }

  // A rewrite replaces the script, so the view warns about unsaved edits before calling this
  const rewrite = async (comment: string) => {
    const current = script.value
    if (!current || !waiting.value || busy.value || !comment.trim()) return false
    busy.value = true
    error.value = null
    try {
      const res = await productionProvider.rewriteScript(current.videoId, comment.trim(), current.timestamp)
      if (!res.success) return await failed(res, current.videoId)
      discard()
      await refresh(current.videoId)
      return true
    } finally {
      busy.value = false
    }
  }

  const reject = async () => {
    const current = script.value
    if (!current || !waiting.value || busy.value) return false
    busy.value = true
    error.value = null
    try {
      const done = await production.rejectVideo(current.videoId, current.timestamp)
      if (!done) {
        const message = production.error ?? 'Request failed'
        await refresh(current.videoId)
        error.value = message
        return false
      }
      discard()
      await refresh(current.videoId)
      return true
    } finally {
      busy.value = false
    }
  }

  return {
    script,
    rows,
    loading,
    busy,
    error,
    dirty,
    outdated,
    editable,
    waiting,
    problems,
    canSave,
    canApprove,
    load,
    refresh,
    discard,
    insert,
    remove,
    save,
    approve,
    rewrite,
    reject,
  }
})
