<script setup lang="ts">
defineProps<{
  title: string
  subtitle?: string
  icon?: string
}>()
</script>

<template>
  <v-card variant="outlined" class="pa-8 text-center">
    <v-icon :icon="icon ?? 'mdi-inbox-outline'" size="48" color="medium-emphasis" class="mb-3" />
    <div class="text-h6 mb-1">{{ title }}</div>
    <div v-if="subtitle" class="text-body-2 text-medium-emphasis mb-4">{{ subtitle }}</div>
    <slot />
  </v-card>
</template>
