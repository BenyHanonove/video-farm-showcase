<script setup lang="ts">
defineProps<{
  title: string
  value: string | number
  subtitle?: string
  badge?: string
  icon?: string
  color?: string
  to?: string
}>()
</script>

<template>
  <v-card :to="to" :hover="Boolean(to)" class="pa-4 d-flex flex-column justify-space-between" height="100%">
    <div>
      <div class="d-flex align-center justify-space-between mb-2">
        <span class="text-body-2 text-medium-emphasis">{{ title }}</span>
        <v-avatar v-if="icon" :color="color ?? 'primary'" variant="tonal" size="36">
          <v-icon :icon="icon" size="20" />
        </v-avatar>
      </div>
      <div class="text-h4 font-weight-bold">{{ value }}</div>
    </div>

    <div v-if="subtitle || badge" class="mt-3 pt-3 border-t d-flex align-center justify-space-between ga-2">
      <span v-if="subtitle" class="text-caption text-medium-emphasis text-truncate">{{ subtitle }}</span>
      <v-chip v-if="badge" :color="color ?? 'primary'" size="x-small" variant="tonal" class="flex-shrink-0">
        {{ badge }}
      </v-chip>
    </div>
  </v-card>
</template>
