import {
  createRouter,
  createWebHistory,
  type NavigationGuardNext,
  type RouteLocationNormalized,
  type RouteRecordRaw,
} from 'vue-router'
import { AuthStore } from '@auth/composables/auth.store'
import { driveReturnGuard } from '@settings/utils/driveReturn.util'
import { useAppInitialization } from '@shared/composables/app-init.service'

declare module 'vue-router' {
  interface RouteMeta {
    isPublic?: boolean
    title?: string
  }
}

// Dynamic scan for module index.ts route exports (bar-ops-dashboard pattern)
const modules = import.meta.glob<{ routes?: RouteRecordRaw[] }>('../../modules/*/index.ts', {
  eager: true,
})

const moduleRoutes: RouteRecordRaw[] = []
for (const path in modules) {
  const mod = modules[path]
  if (mod?.routes) {
    moduleRoutes.push(...mod.routes)
  }
}

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/dashboard' },
  ...moduleRoutes,
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

// Before the auth guard, so Google's answer survives a login
router.beforeEach(driveReturnGuard)

// Global authentication navigation guard + one-time session data preload
router.beforeEach(
  (to: RouteLocationNormalized, _from: RouteLocationNormalized, next: NavigationGuardNext) => {
    const authStore = AuthStore()
    const appInit = useAppInitialization()

    if (!authStore.isAuthenticated) {
      appInit.resetInitialization()
      if (!to.meta.isPublic) {
        return next({ name: 'login' })
      }
      return next()
    }

    if (to.name === 'login') {
      return next('/dashboard')
    }

    if (!to.meta.isPublic) {
      void appInit.loadDashboardData()
    }

    return next()
  },
)

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} — Video Farm` : 'Video Farm Dashboard'
})

export default router
