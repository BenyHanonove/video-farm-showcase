<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
  { title: 'Dashboard', icon: 'mdi-view-dashboard-outline', to: '/dashboard' },
  { title: 'Channels', icon: 'mdi-television-classic', to: '/dashboard/channels' },
  { title: 'Archived', icon: 'mdi-archive-outline', to: '/dashboard/archived-channels' },
  { title: 'Art Styles', icon: 'mdi-palette-outline', to: '/dashboard/art-styles' },
  { title: 'Prompts', icon: 'mdi-text-box-edit-outline', to: '/dashboard/prompts' },
  { title: 'Pitches', icon: 'mdi-lightbulb-outline', to: '/dashboard/pitches' },
  { title: 'Videos', icon: 'mdi-movie-open-outline', to: '/dashboard/videos' },
  { title: 'Operations', icon: 'mdi-server-network', to: '/dashboard/operations' },
  { title: 'Insights', icon: 'mdi-chart-line', to: '/dashboard/insights' },
  { title: 'Settings', icon: 'mdi-cog-outline', to: '/dashboard/settings' },
]

const currentPageTitle = computed(() => {
  if (route.meta.title) return route.meta.title
  const match = navItems.find((item) => item.to === route.path)
  return match?.title ?? 'Dashboard'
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
  <v-navigation-drawer v-model="drawer" width="240">
    <div class="px-4 d-flex align-center ga-2" style="height: 56px">
      <v-icon icon="mdi-play-box" color="primary" size="20" class="flex-shrink-0" />
      <span class="text-subtitle-2 font-weight-bold text-truncate">Video Farm</span>
      <v-chip
        size="x-small"
        color="secondary"
        variant="tonal"
        class="text-uppercase font-weight-medium flex-shrink-0"
      >
        {{ env.stage }}
      </v-chip>
    </div>

    <v-divider />

    <v-list density="comfortable" nav class="pa-2">
      <v-list-item
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        :prepend-icon="item.icon"
        :title="item.title"
        exact
        rounded="lg"
        color="primary"
      />
    </v-list>
  </v-navigation-drawer>

  <v-app-bar flat border="b" height="56" class="px-2">
    <v-btn
      icon="mdi-menu"
      variant="text"
      size="small"
      class="text-medium-emphasis"
      aria-label="Toggle navigation"
      @click="drawer = !drawer"
    />

    <v-divider vertical inset class="mx-2 d-none d-sm-block" />

    <div class="d-flex align-center text-truncate">
      <span class="text-body-2 text-medium-emphasis d-none d-sm-inline">Console</span>
      <span class="text-body-2 text-disabled mx-2 d-none d-sm-inline">/</span>
      <span class="text-subtitle-2 font-weight-semibold text-truncate">
        {{ currentPageTitle }}
      </span>
    </div>

    <v-spacer />

    <v-menu location="bottom end" :offset="8">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          variant="outlined"
          rounded="pill"
          size="small"
          class="pl-1 pr-2 text-none border-opacity-25"
          color="grey-lighten-1"
        >
          <v-avatar
            color="primary"
            variant="tonal"
            size="24"
            class="mr-sm-2 text-caption font-weight-bold"
          >
            {{ userInitial }}
          </v-avatar>
          <span
            v-if="authStore.email"
            class="text-body-2 text-high-emphasis font-weight-medium d-none d-sm-inline mr-1 text-truncate"
            style="max-width: 180px"
          >
            {{ authStore.email }}
          </span>
          <v-icon icon="mdi-chevron-down" size="16" class="text-medium-emphasis" />
        </v-btn>
      </template>

      <v-card min-width="220" rounded="lg" border elevation="4">
        <div v-if="authStore.email" class="px-3 py-2.5">
          <div class="text-body-2 font-weight-medium text-truncate">{{ authStore.email }}</div>
          <div class="text-caption text-medium-emphasis">Signed in</div>
        </div>
        <v-divider v-if="authStore.email" />
        <v-list density="compact" nav class="pa-1.5">
          <v-list-item
            prepend-icon="mdi-cog-outline"
            title="Settings"
            to="/dashboard/settings"
            rounded="lg"
          />
          <v-list-item
            prepend-icon="mdi-logout"
            title="Sign out"
            base-color="error"
            rounded="lg"
            @click="handleLogout"
          />
        </v-list>
      </v-card>
    </v-menu>

    <v-progress-linear
      v-if="isNavigating"
      indeterminate
      color="primary"
      location="bottom"
      absolute
    />
  </v-app-bar>

  <v-main>
    <v-container fluid class="pa-6">
      <slot />
    </v-container>
  </v-main>
</template>
