import { defineStore } from 'pinia'
import { ref } from 'vue'
import { chatProvider } from '@shared/providers/chat.provider'
import type { IChatMessage, IChatRequest, IChatSubject } from '@shared/types/IChat.types'

export const CHAT_POLL_MS = 3000

// The one chat on screen. Opening or closing starts a new session, and late replies of an older one are ignored
export const ChatStore = defineStore('chat', () => {
  const messages = ref<IChatMessage[]>([])
  // The AI has not answered yet
  const pending = ref(false)
  // An applied thumbnail change is still being drawn
  const drawing = ref(false)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)

  let subject: IChatSubject | null = null
  let session = 0
  // Raised by every local change, so that an older thread read cannot undo it
  let version = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let ticking = false

  const reset = (next: IChatSubject | null) => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    ticking = false
    subject = next
    session += 1
    messages.value = []
    pending.value = false
    drawing.value = false
    loading.value = false
    busy.value = false
    error.value = null
  }

  const load = async () => {
    const current = subject
    if (!current) return
    const mine = session
    const seen = version
    const res = await chatProvider.getThread(current.api, current.path)
    if (mine !== session || seen !== version) return
    if (!res.success || !res.data) {
      error.value = res.message
      return
    }
    error.value = null
    messages.value = res.data.items
    pending.value = res.data.pending
  }

  const checkDrawing = async () => {
    const current = subject
    if (!current?.drawing) return
    const mine = session
    const still = await current.drawing()
    if (mine !== session || still === null) return
    const finished = drawing.value && !still
    drawing.value = still
    // The thread now says whether the picture was made
    if (finished) {
      version += 1
      await load()
    }
  }

  // One poll at a time, and only while something is awaited
  const schedule = () => {
    if (timer !== null || ticking || !(pending.value || drawing.value)) return
    const mine = session
    timer = setTimeout(async () => {
      timer = null
      ticking = true
      if (pending.value) await load()
      if (mine === session && drawing.value) await checkDrawing()
      if (mine !== session) return
      ticking = false
      schedule()
    }, CHAT_POLL_MS)
  }

  // The token of the next chat, so that a caller can close exactly the one it opened
  const token = () => session + 1

  const open = async (next: IChatSubject) => {
    reset(next)
    const mine = session
    loading.value = true
    await Promise.all([load(), checkDrawing()])
    if (mine !== session) return mine
    loading.value = false
    schedule()
    return mine
  }

  const close = (opened: number) => {
    if (opened === session) reset(null)
  }

  const send = async (request: IChatRequest) => {
    const current = subject
    if (!current || busy.value) return false
    const mine = session
    busy.value = true
    error.value = null
    const res = await chatProvider.send(current.api, current.path, request)
    if (mine !== session) return res.success
    version += 1
    if (res.success && res.data) {
      messages.value = [...messages.value, res.data]
      pending.value = true
    } else {
      // The message may be stored or a turn may be running, so the thread is read again
      await load()
      if (mine !== session) return false
      error.value = res.message
    }
    busy.value = false
    schedule()
    return res.success
  }

  const change = async (action: 'apply' | 'undo', messageId: string) => {
    const current = subject
    if (!current || busy.value) return false
    const mine = session
    busy.value = true
    error.value = null
    const res = await chatProvider[action](current.api, current.path, messageId)
    const done = res.success && res.data !== null
    if (mine === session) {
      version += 1
      if (res.success && res.data) {
        const { message } = res.data
        messages.value = messages.value.map((m) => (m.id === message.id ? message : m))
        drawing.value = current.drawing !== undefined && res.data.pending === true
      } else {
        await load()
        if (mine === session) error.value = res.message
      }
    }
    // The host is told even when its chat was closed meanwhile: the item may have changed
    await current.onChanged(done ? res.data : null)
    if (mine === session) {
      busy.value = false
      schedule()
    }
    return done
  }

  const apply = (messageId: string) => change('apply', messageId)
  const undo = (messageId: string) => change('undo', messageId)

  return { messages, pending, drawing, loading, busy, error, token, open, close, send, apply, undo }
})
