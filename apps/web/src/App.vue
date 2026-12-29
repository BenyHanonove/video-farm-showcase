<script setup lang="ts">
import { useRoute } from 'vue-router'
import AppLayout from '@shared/components/layout/AppLayout.vue'
import AppSnackbar from '@shared/components/feedback/AppSnackbar.vue'

const route = useRoute()
</script>

<template>
  <v-app>
    <RouterView v-if="route.meta.isPublic" />
    <AppLayout v-else>
      <RouterView />
    </AppLayout>
    <AppSnackbar />
  </v-app>
</template>

<style>
:root {
  color-scheme: light dark;
}
</style>
