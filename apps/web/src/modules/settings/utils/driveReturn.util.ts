import type { RouteLocationNormalized, RouteLocationRaw } from 'vue-router'

// What Google sent back; kept for this tab only, so a login in between does not lose it
const STORAGE_KEY = 'vf-drive-return'

export type IDriveReturn = { state: string; code: string } | { state: string; refused: true }

export function readDriveReturn(): IDriveReturn | null {
  const raw = sessionStorage.getItem(STORAGE_KEY)
  return raw ? (JSON.parse(raw) as IDriveReturn) : null
}

export function clearDriveReturn(): void {
  sessionStorage.removeItem(STORAGE_KEY)
}

// Runs before the auth guard: keep Google's answer and take it out of the address
export function driveReturnGuard(to: RouteLocationNormalized): RouteLocationRaw | true {
  const { state, code, error } = to.query
  if (to.name !== 'settings' || typeof state !== 'string') return true
  let answer: IDriveReturn
  if (typeof code === 'string') answer = { state, code }
  else if (typeof error === 'string') answer = { state, refused: true }
  else return true
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(answer))
  return { name: 'settings', replace: true }
}
