import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ScriptStore } from '@production/composables/script.store'
import { productionProvider } from '@production/providers/production.provider'
import productionRepository from '@production/repository/production.repository'
import type { IScript, IScriptScene } from '@production/types/IProduction.types'
import { productionApi } from '@shared/repository/api'

const scene = (no: number, speech = `Speech ${no}`): IScriptScene => ({
  no,
  chapter: 1,
  speech,
  overlayText: '',
  visual: 'image',
  picture: `Picture ${no}`,
  visualPrompt: `Full ${no}`,
  pause: false,
  estSeconds: 4,
})

const script = (over: Partial<IScript> = {}): IScript => ({
  videoId: 'v1',
  status: 'awaiting_script_approval',
  timestamp: 5,
  editable: true,
  chapters: [{ title: 'One' }],
  scenes: [scene(1), scene(2)],
  ...over,
})

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })
const fail = (statusCode: number) => ({ success: false, message: 'Stale', statusCode, data: null })
const get = () => vi.spyOn(productionProvider, 'getScript')

const loaded = async (reply = script()) => {
  get().mockResolvedValue(ok(reply))
  const store = ScriptStore()
  await store.load('v1')
  return store
}

describe('ScriptStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
    vi.spyOn(productionProvider, 'getVideo').mockResolvedValue(fail(404))
  })

  it('keeps unsaved edits when the script is loaded again', async () => {
    const store = await loaded()
    expect(store.dirty).toBe(false)
    store.rows[0]!.speech = 'Mine'

    get().mockResolvedValue(ok(script({ timestamp: 9 })))
    await store.load('v1')
    expect(store.rows[0]!.speech).toBe('Mine')
    expect(store.script?.timestamp).toBe(9)
    expect(store.outdated).toBe(false)
    expect(store.canSave).toBe(true)
  })

  it('does not save over a script that changed elsewhere until the edits are discarded', async () => {
    const store = await loaded()
    store.rows[0]!.speech = 'Mine'

    get().mockResolvedValue(ok(script({ timestamp: 9, scenes: [scene(1, 'Theirs')] })))
    await store.load('v1')
    expect(store.rows[0]!.speech).toBe('Mine')
    expect(store.outdated).toBe(true)
    expect(store.canSave).toBe(false)

    store.discard()
    expect(store.rows.map((r) => r.speech)).toEqual(['Theirs'])
    expect([store.outdated, store.dirty]).toEqual([false, false])
  })

  it('takes the new script when nothing is unsaved, and always for another video', async () => {
    const store = await loaded()
    get().mockResolvedValue(ok(script({ scenes: [scene(1, 'New')] })))
    await store.load('v1')
    expect(store.rows.map((r) => r.speech)).toEqual(['New'])

    store.rows[0]!.speech = 'Mine'
    get().mockResolvedValue(ok(script({ videoId: 'v2' })))
    await store.load('v2')
    expect(store.rows[0]!.speech).toBe('Speech 1')
    expect(store.dirty).toBe(false)
  })

  it('sends the whole list and shows the scenes of the reply', async () => {
    const store = await loaded()
    store.remove(0)
    store.insert(1)
    store.rows[1]!.speech = 'Added'
    store.rows[1]!.picture = 'A tree'
    const save = vi
      .spyOn(productionProvider, 'saveScript')
      .mockResolvedValue(ok(script({ timestamp: 6, scenes: [scene(1, 'Server')] })))

    expect(await store.save()).toBe(true)
    expect(save).toHaveBeenCalledWith(
      'v1',
      [
        { no: 2, speech: 'Speech 2', picture: 'Picture 2', overlayText: '', pause: false },
        { speech: 'Added', picture: 'A tree', overlayText: '', pause: false },
      ],
      5,
    )
    expect(store.rows.map((r) => r.speech)).toEqual(['Server'])
    expect(store.script?.timestamp).toBe(6)
    expect(store.dirty).toBe(false)
  })

  it('blocks a save with invalid scenes', async () => {
    const long = Array(61).fill('word').join(' ')
    const store = await loaded(script({ scenes: [scene(1, long), scene(2)] }))
    store.rows[1]!.pause = true
    // Saved narration may already be long; only changed narration has the limit
    expect(store.canSave).toBe(true)
    store.rows[1]!.speech = long
    expect(store.problems[1]).toContain('60 words')
    store.rows[1]!.speech = ' '
    expect(store.canSave).toBe(false)
    store.rows[1]!.speech = 'Fine'
    store.insert(2)
    store.rows[2]!.speech = 'No picture'
    expect(store.problems[2]).toContain('picture')
    expect(store.canSave).toBe(false)
  })

  it('reloads after a 409 and can save again', async () => {
    const store = await loaded()
    store.rows[0]!.speech = 'Mine'
    const save = vi.spyOn(productionProvider, 'saveScript').mockResolvedValueOnce(fail(409))
    get().mockResolvedValue(ok(script({ timestamp: 9 })))

    expect(await store.save()).toBe(false)
    expect(store.error).toBe('Stale')
    expect(store.rows[0]!.speech).toBe('Mine')

    save.mockResolvedValueOnce(ok(script({ timestamp: 10, scenes: [scene(1, 'Mine'), scene(2)] })))
    expect(await store.save()).toBe(true)
    expect(save).toHaveBeenLastCalledWith('v1', expect.any(Array), 9)
  })

  it('never approves with unsaved edits, and reloads after approving', async () => {
    const store = await loaded()
    const approve = vi.spyOn(productionProvider, 'approveScript').mockResolvedValue(ok({ started: true }))
    store.rows[0]!.speech = 'Mine'
    expect(await store.approve()).toBe(false)
    expect(approve).not.toHaveBeenCalled()
    expect(store.rows[0]!.speech).toBe('Mine')

    store.discard()
    get().mockResolvedValue(ok(script({ status: 'preparing', editable: false, timestamp: 7 })))
    expect(await store.approve()).toBe(true)
    expect(approve).toHaveBeenCalledWith('v1', 5)
    expect(store.script?.status).toBe('preparing')
    expect(store.canApprove).toBe(false)
  })

  it('drops the edits only when a rewrite starts', async () => {
    const store = await loaded()
    store.rows[0]!.speech = 'Mine'
    const rewrite = vi.spyOn(productionProvider, 'rewriteScript').mockResolvedValueOnce(fail(409))
    expect(await store.rewrite('Shorter')).toBe(false)
    expect(store.rows[0]!.speech).toBe('Mine')

    rewrite.mockResolvedValueOnce(ok({ started: true }))
    expect(await store.rewrite('Shorter')).toBe(true)
    expect(rewrite).toHaveBeenLastCalledWith('v1', 'Shorter', 5)
    expect(store.dirty).toBe(false)
  })

  it('calls the script routes', async () => {
    const response = { status: 200, data: { message: 'OK', data: null } }
    const getRoute = vi.spyOn(productionApi, 'get').mockResolvedValue(response)
    const put = vi.spyOn(productionApi, 'put').mockResolvedValue(response)
    const post = vi.spyOn(productionApi, 'post').mockResolvedValue(response)

    await productionRepository.getScript('v1')
    await productionRepository.saveScript('v1', [{ speech: 'a' }], 2)
    await productionRepository.approveScript('v1', 2)
    await productionRepository.rewriteScript('v1', 'c', 2)

    expect(getRoute).toHaveBeenCalledWith('/videos/v1/script', { params: undefined })
    expect(put).toHaveBeenCalledWith('/videos/v1/script', { scenes: [{ speech: 'a' }], timestamp: 2 })
    expect(post).toHaveBeenCalledWith('/videos/v1/script/approve', { timestamp: 2 })
    expect(post).toHaveBeenCalledWith('/videos/v1/script/rewrite', { comment: 'c', timestamp: 2 })
  })
})
