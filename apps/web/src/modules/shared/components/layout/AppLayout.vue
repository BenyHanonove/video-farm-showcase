<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  PlaySquare,
  Settings,
  Tv,
  X,
} from 'lucide-vue-next'
import { Avatar, AvatarFallback } from '@ui/avatar'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@ui/dropdown-menu'
import { Progress } from '@ui/progress'
import { Separator } from '@ui/separator'
import { env } from '@env'
import { AuthStore } from '@auth/composables/auth.store'

const drawer = ref(false)
const isNavigating = ref(false)
const route = useRoute()
const router = useRouter()
const authStore = AuthStore()

const removeBeforeEach = router.beforeEach(() => {
  isNavigating.value = true
})
const removeAfterEach = router.afterEach(() => {
  isNavigating.value = false
  drawer.value = false
})
const removeOnError = router.onError(() => {
  isNavigating.value = false
})

const closeDrawer = () => {
  drawer.value = false
}

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && drawer.value) {
    closeDrawer()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  removeBeforeEach()
  removeAfterEach()
  removeOnError()
})

const navItems = [
  { title: 'Home', icon: LayoutDashboard, to: '/dashboard' },
  { title: 'Channels', icon: Tv, to: '/dashboard/channels' },
  { title: 'Settings', icon: Settings, to: '/dashboard/settings' },
]

const currentPageTitle = computed(() => {
  if (route.meta.title) return route.meta.title
  const match = navItems.find((item) => item.to === route.path)
  return match?.title ?? 'Home'
})

const userInitial = computed(() => {
  const email = authStore.email?.trim()
  return email ? email.charAt(0).toUpperCase() : 'U'
})

const handleLogout = async () => {
  closeDrawer()
  authStore.logout()
  await router.push({ name: 'login' })
}
</script>

<template>
  <div class="flex min-h-screen flex-col bg-background text-foreground">
    <!-- Scrim backdrop -->
    <div
      class="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] transition-opacity duration-200"
      :class="drawer ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'"
      aria-hidden="true"
      @click="closeDrawer"
    />

    <!-- Full-height overlay navigation drawer -->
    <aside
      id="app-nav-drawer"
      aria-label="Primary navigation"
      :aria-hidden="!drawer"
      class="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r bg-card/95 shadow-2xl backdrop-blur-md transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
      :class="
        drawer
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none -translate-x-full opacity-0'
      "
    >
      <div class="flex items-center gap-3 px-4 py-3.5">
        <div
          class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/20"
        >
          <PlaySquare class="size-5" />
        </div>
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <span class="truncate text-sm font-bold tracking-tight">Video Farm</span>
          <Badge variant="secondary" class="shrink-0 uppercase">
            {{ env.stage }}
          </Badge>
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
          aria-label="Close navigation"
          @click="closeDrawer"
        >
          <X class="size-4" />
        </Button>
      </div>

      <Separator />

      <div class="flex flex-1 flex-col overflow-y-auto px-3 py-4">
        <div
          class="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Workspace
        </div>
        <nav class="flex flex-col gap-1">
          <RouterLink
            v-for="item in navItems"
            :key="item.to"
            :to="item.to"
            :tabindex="drawer ? 0 : -1"
            exact-active-class="bg-primary/12 font-semibold text-primary ring-1 ring-primary/20 before:opacity-100"
            class="relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors before:absolute before:left-0 before:top-2.5 before:bottom-2.5 before:w-1 before:rounded-r-full before:bg-primary before:opacity-0 before:transition-opacity hover:bg-muted hover:text-foreground"
            @click="closeDrawer"
          >
            <component :is="item.icon" class="size-4 shrink-0" />
            <span class="truncate">{{ item.title }}</span>
          </RouterLink>
        </nav>
      </div>

      <Separator />

      <div class="p-3">
        <div class="flex items-center gap-2.5 rounded-xl border bg-background/80 p-2.5">
          <Avatar class="h-8 w-8 shrink-0">
            <AvatarFallback class="bg-primary/15 text-xs font-bold text-primary">
              {{ userInitial }}
            </AvatarFallback>
          </Avatar>
          <div class="min-w-0 flex-1">
            <div class="truncate text-xs font-semibold">
              {{ authStore.email || 'Account' }}
            </div>
            <div class="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span class="size-1.5 rounded-full bg-success" />
              <span>Signed in</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
            aria-label="Sign out"
            :tabindex="drawer ? 0 : -1"
            @click="handleLogout"
          >
            <LogOut class="size-4" />
          </Button>
        </div>
      </div>
    </aside>

    <!-- Full-width app shell -->
    <div class="flex min-w-0 flex-1 flex-col">
      <header class="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card px-4">
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 text-muted-foreground"
          aria-label="Toggle navigation"
          aria-controls="app-nav-drawer"
          :aria-expanded="drawer"
          @click="drawer = !drawer"
        >
          <Menu class="size-4" />
        </Button>

        <Separator orientation="vertical" class="mx-1 hidden h-5 sm:block" />

        <div class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold">
            {{ currentPageTitle }}
          </span>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="outline" size="sm" class="h-8 gap-2 rounded-full pl-1 pr-2.5">
              <Avatar class="h-6 w-6">
                <AvatarFallback class="bg-primary/15 text-xs font-bold text-primary">
                  {{ userInitial }}
                </AvatarFallback>
              </Avatar>
              <span
                v-if="authStore.email"
                class="hidden max-w-[180px] truncate text-sm font-medium sm:inline"
              >
                {{ authStore.email }}
              </span>
              <ChevronDown class="size-4 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" class="w-56">
            <template v-if="authStore.email">
              <div class="px-2.5 py-2">
                <div class="truncate text-sm font-medium">{{ authStore.email }}</div>
                <div class="text-xs text-muted-foreground">Signed in</div>
              </div>
              <DropdownMenuSeparator />
            </template>
            <DropdownMenuItem @select="void router.push('/dashboard/settings')">
              <Settings class="size-4 text-muted-foreground" />
              <span>Settings</span>
            </DropdownMenuItem>
            <DropdownMenuItem class="text-destructive focus:text-destructive" @select="handleLogout">
              <LogOut class="size-4" />
              <span>Sign out</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Progress
          v-if="isNavigating"
          class="absolute inset-x-0 bottom-0 h-0.5 rounded-none"
        />
      </header>

      <main class="min-w-0 flex-1 p-6">
        <slot />
      </main>
    </div>
  </div>
</template>
