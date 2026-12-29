import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import LoginView from '@auth/views/LoginView.vue'
import { AuthStore } from '@auth/composables/auth.store'
import GoogleDriveCard from '@settings/components/GoogleDriveCard.vue'
import { settingsProvider } from '@settings/providers/settings.provider'
import type { IDriveStatus } from '@settings/types/ISettings.types'
import { driveReturnGuard, readDriveReturn } from '@settings/utils/driveReturn.util'
import { redirectTo } from '@settings/utils/redirect.util'
import { channelsApi } from '@shared/repository/api'
import { SnackbarStore } from '@shared/composables/snackbar.store'

vi.mock('@settings/utils/redirect.util', () => ({ redirectTo: vi.fn() }))
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
enableAutoUnmount(afterEach)

const CLIENT_ID = '123-abc.apps.googleusercontent.com'
const CLIENT_VALUE = 'unit-test-client-value'
const CONSENT = 'https://accounts.google.com/o/oauth2/v2/auth?state=st'
const REDIRECT = `${window.location.origin}/dashboard/settings`
const RETURN = '/dashboard/settings?state=st&code=co&scope=drive&iss=x'

const ok = <T>(data: T) => ({ success: true, message: 'OK', statusCode: 200, data })
const failed = (message: string, statusCode: number) => ({ success: false, message, statusCode, data: null })
const status = (value: IDriveStatus) => vi.spyOn(settingsProvider, 'getDriveStatus').mockResolvedValue(ok(value))
const linked: IDriveStatus = { connected: true, connectedAt: 1_700_000_000_000, hasClientId: true }
const unlinked: IDriveStatus = { connected: false, hasClientId: false }

const empty = { template: '<div />' }
const makeRouter = (isAuthenticated: () => boolean) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dashboard', name: 'dashboard', component: empty },
      { path: '/dashboard/settings', name: 'settings', component: empty },
      { path: '/login', name: 'login', component: empty },
    ],
  })
  router.beforeEach(driveReturnGuard)
  router.beforeEach((to) => (to.name !== 'login' && !isAuthenticated() ? { name: 'login' } : true))
  return router
}

const render = async () => {
  const wrapper = mount(GoogleDriveCard, { global: { plugins: [createVuetify()] } })
  await flushPromises()
  const button = (text: string) => wrapper.findAll('button').find((b) => b.text() === text)
  return { wrapper, button }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  vi.mocked(redirectTo).mockReset()
  sessionStorage.clear()
})

describe('return from Google', () => {
  it('keeps the code and state for the page and removes them from the address', async () => {
    const router = makeRouter(() => true)
    await router.push(RETURN)
    expect(router.currentRoute.value.fullPath).toBe('/dashboard/settings')
    expect(readDriveReturn()).toEqual({ state: 'st', code: 'co' })
  })

  it('survives a login in between', async () => {
    const router = makeRouter(() => false)
    await router.push(RETURN)
    expect(router.currentRoute.value.fullPath).toBe('/login')
    expect(readDriveReturn()).toEqual({ state: 'st', code: 'co' })
  })

  it('is wired into the app router ahead of the login check', async () => {
    const { default: router } = await import('@router')
    await router.push(RETURN)
    expect(window.location.pathname + window.location.search).toBe('/login')
    expect(readDriveReturn()).toEqual({ state: 'st', code: 'co' })
  })

  it('ignores other addresses', async () => {
    const router = makeRouter(() => true)
    await router.push('/dashboard/settings?code=co')
    await router.push('/dashboard?state=st&code=co')
    expect(readDriveReturn()).toBeNull()
  })

  it.each([
    [true, '/dashboard/settings'],
    [false, '/dashboard'],
  ])('login goes on to Settings only while a link is waiting (%s)', async (waiting, target) => {
    const router = makeRouter(() => true)
    if (waiting) await router.push(RETURN)
    await router.push('/login')
    vi.spyOn(AuthStore(), 'login').mockResolvedValue(true)
    const wrapper = mount(LoginView, {
      global: { plugins: [router, createVuetify()], stubs: { VMain: { template: '<div><slot /></div>' } } },
    })
    const [email, password] = wrapper.findAll('input')
    await email!.setValue('owner@example.com')
    await password!.setValue('x')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(target)
  })
})

describe('Google Drive card', () => {
  it('calls the four routes', async () => {
    const answer = { status: 200, data: { message: 'OK', data: null } }
    const get = vi.spyOn(channelsApi, 'get').mockResolvedValue(answer)
    const post = vi.spyOn(channelsApi, 'post').mockResolvedValue(answer)
    const del = vi.spyOn(channelsApi, 'delete').mockResolvedValue(answer)
    await settingsProvider.getDriveStatus()
    await settingsProvider.authorizeDrive({ redirectUri: REDIRECT })
    await settingsProvider.completeDrive({ code: 'co', state: 'st' })
    await settingsProvider.disconnectDrive()
    expect(get.mock.calls[0]![0]).toBe('/me/drive')
    expect(post.mock.calls).toEqual([
      ['/me/drive/authorize', { redirectUri: REDIRECT }],
      ['/me/drive/complete', { code: 'co', state: 'st' }],
    ])
    expect(del).toHaveBeenCalledWith('/me/drive')
  })

  it('connects with the typed client and shows the address to register', async () => {
    status(unlinked)
    const authorize = vi.spyOn(settingsProvider, 'authorizeDrive').mockResolvedValue(ok({ consentUrl: CONSENT }))
    const { wrapper, button } = await render()
    expect(wrapper.text()).toContain('Not connected')
    expect(wrapper.text()).toContain(REDIRECT)
    expect(button('Connect')!.attributes('disabled')).toBeDefined()
    expect(button('Disconnect')).toBeUndefined()

    await wrapper.find('input[name="drive-client-id"]').setValue(CLIENT_ID)
    const secret = wrapper.find('input[name="drive-client-secret"]')
    expect(secret.attributes('type')).toBe('password')
    await secret.setValue(CLIENT_VALUE)
    await button('Connect')!.trigger('click')
    await flushPromises()
    expect(authorize).toHaveBeenCalledWith({ redirectUri: REDIRECT, clientId: CLIENT_ID, clientSecret: CLIENT_VALUE })
    expect(redirectTo).toHaveBeenCalledWith(CONSENT)
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(CLIENT_VALUE)
  })

  it('replaces with one click', async () => {
    status(linked)
    const authorize = vi.spyOn(settingsProvider, 'authorizeDrive').mockResolvedValue(ok({ consentUrl: CONSENT }))
    const { wrapper, button } = await render()
    expect(wrapper.text()).toContain('Connected')
    await button('Replace')!.trigger('click')
    await flushPromises()
    expect(authorize).toHaveBeenCalledWith({ redirectUri: REDIRECT })
    expect(redirectTo).toHaveBeenCalledWith(CONSENT)
  })

  it('never opens a page that is not Google', async () => {
    status(linked)
    vi.spyOn(settingsProvider, 'authorizeDrive').mockResolvedValue(ok({ consentUrl: 'https://accounts.google.com.example.com/' }))
    const { button } = await render()
    await button('Replace')!.trigger('click')
    await flushPromises()
    expect(redirectTo).not.toHaveBeenCalled()
    expect(SnackbarStore().color).toBe('error')
  })

  it('finishes the link once on return', async () => {
    await makeRouter(() => true).push(RETURN)
    const get = status(unlinked)
    const complete = vi
      .spyOn(settingsProvider, 'completeDrive')
      .mockResolvedValue(ok({ connected: true as const, connectedAt: 5 }))
    const { wrapper } = await render()
    expect(complete).toHaveBeenCalledWith({ state: 'st', code: 'co' })
    expect(get).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Connected')
    expect(readDriveReturn()).toBeNull()
    await render()
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('a card drawn again while the link is finishing does not overwrite the result', async () => {
    await makeRouter(() => true).push(RETURN)
    const get = status(unlinked)
    let finish: (() => void) | undefined
    vi.spyOn(settingsProvider, 'completeDrive').mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(ok({ connected: true as const, connectedAt: 5 })))),
    )
    const first = await render()
    first.wrapper.unmount()
    const { wrapper } = await render()
    finish!()
    await flushPromises()
    expect(get).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Connected on')
  })

  it('shows why the link failed and the state that is still true', async () => {
    await makeRouter(() => true).push(RETURN)
    status(linked)
    vi.spyOn(settingsProvider, 'completeDrive').mockResolvedValue(failed('Connect again.', 400))
    const { wrapper, button } = await render()
    expect(SnackbarStore().message).toBe('Connect again.')
    expect(wrapper.text()).toContain('Connect again.')
    expect(button('Replace')).toBeDefined()
    expect(readDriveReturn()).toBeNull()
  })

  it('keeps the return when the login ran out, so it finishes after signing in', async () => {
    await makeRouter(() => true).push(RETURN)
    status(unlinked)
    vi.spyOn(settingsProvider, 'completeDrive').mockResolvedValue(failed('Unauthorized', 401))
    await render()
    expect(readDriveReturn()).toEqual({ state: 'st', code: 'co' })
  })

  it('reports a refused consent in its own words, without calling the API', async () => {
    await makeRouter(() => true).push('/dashboard/settings?state=st&error=call-this-number')
    status(unlinked)
    const complete = vi.spyOn(settingsProvider, 'completeDrive')
    const { wrapper } = await render()
    expect(complete).not.toHaveBeenCalled()
    expect(SnackbarStore().message).toBe('Google Drive was not connected: Google did not grant access.')
    expect(wrapper.text()).not.toContain('call-this-number')
    expect(readDriveReturn()).toBeNull()
  })

  it('disconnects', async () => {
    status(linked)
    const disconnect = vi.spyOn(settingsProvider, 'disconnectDrive').mockResolvedValue(ok({ connected: false as const }))
    const { wrapper, button } = await render()
    await button('Disconnect')!.trigger('click')
    await flushPromises()
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Not connected')
  })
})

describe('setup guide', () => {
  const choose = async (wrapper: Awaited<ReturnType<typeof render>>['wrapper'], content: object | string) => {
    const text = typeof content === 'string' ? content : JSON.stringify(content)
    // jsdom's File has no text(), which every browser the dashboard runs in does
    const file = Object.assign(new File([text], 'client.json'), { text: async () => text })
    wrapper.findComponent({ name: 'VFileInput' }).vm.$emit('update:modelValue', file)
    await vi.waitFor(() => expect(wrapper.text()).toMatch(/Key file loaded|not a|Desktop/))
  }
  const value = (wrapper: Awaited<ReturnType<typeof render>>['wrapper'], name: string) =>
    (wrapper.find(`input[name="${name}"]`).element as HTMLInputElement).value

  it('is shown with the Google links until a client is stored', async () => {
    status(unlinked)
    const { wrapper } = await render()
    const links = wrapper.findAll('a').map((a) => a.attributes('href'))
    expect(links).toEqual([
      'https://console.cloud.google.com/apis/library/drive.googleapis.com',
      'https://console.cloud.google.com/auth/audience',
      'https://console.cloud.google.com/auth/clients',
    ])
  })

  it('is hidden once connected', async () => {
    status(linked)
    const { wrapper } = await render()
    expect(wrapper.findAll('a')).toHaveLength(0)
  })

  it('copies the redirect address', async () => {
    status(unlinked)
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { button } = await render()
    await button('Copy address')!.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(REDIRECT)
  })

  it('fills both fields from the downloaded key file', async () => {
    status(unlinked)
    const { wrapper, button } = await render()
    await choose(wrapper, { web: { client_id: CLIENT_ID, client_secret: CLIENT_VALUE, redirect_uris: [REDIRECT] } })
    expect(value(wrapper, 'drive-client-id')).toBe(CLIENT_ID)
    expect(value(wrapper, 'drive-client-secret')).toBe(CLIENT_VALUE)
    expect(button('Connect')!.attributes('disabled')).toBeUndefined()
  })

  it.each([
    [{ installed: { client_id: CLIENT_ID, client_secret: CLIENT_VALUE } }, 'Desktop'],
    ['not json', 'not a Google client key file'],
    [{ web: { client_id: CLIENT_ID } }, 'not a Google client key file'],
  ])('refuses another file and leaves the fields empty (%#)', async (content, reason) => {
    status(unlinked)
    const { wrapper } = await render()
    await choose(wrapper, content)
    expect(wrapper.text()).toContain(reason)
    expect(value(wrapper, 'drive-client-id')).toBe('')
  })
})
