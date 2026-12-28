import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { CHAT_POLL_MS, ChatStore } from '@shared/composables/chat.store'
import { chatProvider } from '@shared/providers/chat.provider'
import chatRepositories from '@shared/repository/chat.repository'
import { pitchesApi, productionApi } from '@shared/repository/api'
import type { IChatMessage, IChatSubject, IChatThread } from '@shared/types/IChat.types'

const ok = <T>(data: T, statusCode = 200) => ({ success: true, message: 'OK', statusCode, data })
const fail = (statusCode: number) => ({ success: false, message: 'Refused', statusCode, data: null })

const message = (id: string, over: Partial<IChatMessage> = {}): IChatMessage => ({
  id,
  role: 'owner',
  target: 'pitch',
  text: id,
  createdAt: 1,
  ...over,
})
const thread = (items: IChatMessage[], pending = false): IChatThread => ({ items, pending })
const subject = (over: Partial<IChatSubject> = {}): IChatSubject => ({
  api: 'pitches',
  path: '/pitches/p1',
  onChanged: vi.fn(),
  ...over,
})
const get = () => vi.spyOn(chatProvider, 'getThread')
const tick = (times = 1) => vi.advanceTimersByTimeAsync(CHAT_POLL_MS * times)

describe('ChatStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('polls only while a reply is pending', async () => {
    const read = get()
      .mockResolvedValueOnce(ok(thread([message('a')], true)))
      .mockResolvedValueOnce(fail(500))
      .mockResolvedValue(ok(thread([message('a'), message('b', { role: 'ai' })])))
    const store = ChatStore()
    await store.open(subject())
    expect(store.pending).toBe(true)

    await tick(2)
    expect(store.pending).toBe(false)
    expect(store.messages.map((m) => m.id)).toEqual(['a', 'b'])
    await tick(5)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('stops polling when closed', async () => {
    const read = get().mockResolvedValue(ok(thread([message('a')], true)))
    const store = ChatStore()
    const token = store.token()
    await store.open(subject())
    store.close(token)
    await tick(5)
    expect(read).toHaveBeenCalledTimes(1)
    expect(store.messages).toEqual([])
  })

  it('drops a reply that arrives after another chat was opened', async () => {
    let late!: (value: ReturnType<typeof ok<IChatThread>>) => void
    const read = get()
      .mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      .mockResolvedValue(ok(thread([message('mine')])))
    const store = ChatStore()
    void store.open(subject())
    await store.open(subject({ path: '/pitches/p2' }))
    late(ok(thread([message('theirs')], true)))
    await tick(3)
    expect(store.messages.map((m) => m.id)).toEqual(['mine'])
    expect(store.pending).toBe(false)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('leaves a newer chat open when an older panel closes', async () => {
    get().mockResolvedValue(ok(thread([message('a')])))
    const store = ChatStore()
    const first = await store.open(subject())
    await store.open(subject({ path: '/pitches/p2' }))
    store.close(first)
    expect(store.messages).toHaveLength(1)
  })

  it('sends a message, then waits for the answer', async () => {
    get()
      .mockResolvedValueOnce(ok(thread([])))
      .mockResolvedValue(ok(thread([message('a'), message('b', { role: 'ai' })])))
    const send = vi.spyOn(chatProvider, 'send').mockResolvedValue(ok(message('a'), 202))
    const store = ChatStore()
    await store.open(subject())

    expect(await store.send({ text: 'a' })).toBe(true)
    expect(send).toHaveBeenCalledWith('pitches', '/pitches/p1', { text: 'a' })
    expect(store.pending).toBe(true)
    await tick()
    expect(store.messages).toHaveLength(2)
    expect(store.pending).toBe(false)
  })

  it('reports a refused message', async () => {
    get().mockResolvedValue(ok(thread([])))
    vi.spyOn(chatProvider, 'send').mockResolvedValue(fail(409))
    const store = ChatStore()
    await store.open(subject())
    expect(await store.send({ text: 'a' })).toBe(false)
    expect(store.error).toBe('Refused')
    expect(store.messages).toEqual([])
  })

  it('reads the thread again after a failed send, and follows a turn that is running', async () => {
    const read = get()
      .mockResolvedValueOnce(ok(thread([])))
      .mockResolvedValueOnce(ok(thread([message('a')], true)))
      .mockResolvedValue(ok(thread([message('a'), message('b', { role: 'ai' })])))
    vi.spyOn(chatProvider, 'send').mockResolvedValue(fail(500))
    const store = ChatStore()
    await store.open(subject())

    expect(await store.send({ text: 'a' })).toBe(false)
    expect(store.messages.map((m) => m.id)).toEqual(['a'])
    expect([store.pending, store.busy, store.error]).toEqual([true, false, 'Refused'])
    await tick()
    expect(store.messages).toHaveLength(2)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('marks an applied change and hands it to the host', async () => {
    get().mockResolvedValue(ok(thread([message('a', { role: 'ai' })])))
    const change = { message: message('a', { role: 'ai', appliedAt: 2 }), pending: false }
    vi.spyOn(chatProvider, 'apply').mockResolvedValue(ok(change))
    vi.spyOn(chatProvider, 'undo').mockResolvedValue(
      ok({ message: { ...change.message, revertedAt: 3 }, pending: false }),
    )
    const host = subject()
    const store = ChatStore()
    await store.open(host)

    await store.apply('a')
    expect(store.messages[0]?.appliedAt).toBe(2)
    expect(host.onChanged).toHaveBeenCalledWith(change)
    await store.undo('a')
    expect(store.messages[0]?.revertedAt).toBe(3)
  })

  it('reads the thread and the item again after a refused apply', async () => {
    const read = get().mockResolvedValue(ok(thread([message('a', { role: 'ai' })])))
    vi.spyOn(chatProvider, 'apply').mockResolvedValue(fail(409))
    const host = subject()
    const store = ChatStore()
    await store.open(host)

    await store.apply('a')
    expect(read).toHaveBeenCalledTimes(2)
    expect(host.onChanged).toHaveBeenCalledWith(null)
    expect(store.error).toBe('Refused')
  })

  it('waits for a new picture, then reads the thread', async () => {
    const read = get()
      .mockResolvedValueOnce(ok(thread([message('a', { role: 'ai' })])))
      .mockResolvedValue(ok(thread([message('a', { role: 'ai', appliedAt: 9 })])))
    vi.spyOn(chatProvider, 'apply').mockResolvedValue(
      ok({ message: message('a', { role: 'ai' }), pending: true }, 202),
    )
    const drawing = vi
      .fn<() => Promise<boolean | null>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(false)
    const store = ChatStore()
    await store.open(subject({ api: 'production', drawing }))

    await store.apply('a')
    expect(store.drawing).toBe(true)
    await tick(2)
    expect(store.drawing).toBe(true)
    await tick()
    expect(store.drawing).toBe(false)
    expect(store.messages[0]?.appliedAt).toBe(9)
    expect(read).toHaveBeenCalledTimes(2)
    await tick(3)
    expect(drawing).toHaveBeenCalledTimes(4)
  })

  it('resumes waiting when opened while a picture is being drawn', async () => {
    get().mockResolvedValue(ok(thread([])))
    const drawing = vi.fn<() => Promise<boolean | null>>().mockResolvedValue(true)
    const store = ChatStore()
    const token = await store.open(subject({ drawing }))
    expect(store.drawing).toBe(true)
    await tick()
    expect(drawing).toHaveBeenCalledTimes(2)
    store.close(token)
    await tick(3)
    expect(drawing).toHaveBeenCalledTimes(2)
  })

  it('calls the chat routes of each service', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const read = vi.spyOn(pitchesApi, 'get').mockResolvedValue(response)
    const post = vi.spyOn(productionApi, 'post').mockResolvedValue(response)
    await chatRepositories.pitches.thread('/pitches/p1')
    await chatRepositories.production.send('/videos/v1', { text: 'x', target: 'video' })
    await chatRepositories.production.change('/videos/v1', 'm1', 'apply')
    await chatRepositories.production.change('/videos/v1', 'm1', 'undo')
    expect(read).toHaveBeenCalledWith('/pitches/p1/chat', { params: undefined })
    expect(post).toHaveBeenCalledWith('/videos/v1/chat', { text: 'x', target: 'video' })
    expect(post).toHaveBeenCalledWith('/videos/v1/chat/m1/apply', {})
    expect(post).toHaveBeenCalledWith('/videos/v1/chat/m1/undo', {})
  })
})
