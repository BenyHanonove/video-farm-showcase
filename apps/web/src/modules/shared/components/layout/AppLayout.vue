<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ChevronDown,
  LayoutDashboard,
  LogOut,
  Menu,
  PlaySquare,
  Settings,
  Tv,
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

const drawer = ref(true)
const isNavigating = ref(false)
const route = useRoute()
const router = useRouter()
const authStore = AuthStore()

router.beforeEach(() => {
  isNavigating.value = true
})
router.afterEach(() => {
  isNavigating.value = false
})
router.onError(() => {
  isNavigating.value = false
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
  authStore.logout()
  await router.push({ name: 'login' })
}
</script>

<template>
  <div class="flex min-h-screen bg-background text-foreground">
    <aside
      v-if="drawer"
      class="flex w-60 shrink-0 flex-col border-r bg-card"
      aria-label="Primary navigation"
    >
      <div class="flex h-14 items-center gap-2 px-4">
        <PlaySquare class="size-5 shrink-0 text-primary" />
        <span class="truncate text-sm font-bold">Video Farm</span>
        <Badge variant="secondary" class="shrink-0 uppercase">
          {{ env.stage }}
        </Badge>
      </div>

      <Separator />

      <nav class="flex flex-1 flex-col gap-1 p-2">
        <RouterLink
          v-for="item in navItems"
          :key="item.to"
          :to="item.to"
          exact-active-class="bg-primary/15 font-medium text-primary"
          class="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <component :is="item.icon" class="size-4 shrink-0" />
          <span class="truncate">{{ item.title }}</span>
        </RouterLink>
      </nav>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <header class="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card px-4">
        <Button
          variant="ghost"
          size="icon"
          class="h-8 w-8 text-muted-foreground"
          aria-label="Toggle navigation"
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

      <main class="flex-1 min-w-0 p-6">
        <slot />
      </main>
    </div>
  </div>
</template>
