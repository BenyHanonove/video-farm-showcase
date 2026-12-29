<script setup lang="ts">
import { type Component, computed } from 'vue'
import { Archive, Inbox, Palette, Tv } from 'lucide-vue-next'
import { Card } from '@ui/card'

const props = defineProps<{
  title: string
  subtitle?: string
  icon?: string | Component
}>()

const ICON_MAP: Record<string, Component> = {
  'television-classic': Tv,
  tv: Tv,
  'archive-outline': Archive,
  archive: Archive,
  'palette-outline': Palette,
  palette: Palette,
  'inbox-outline': Inbox,
  inbox: Inbox,
}

const resolvedIcon = computed<Component>(() => {
  if (!props.icon) return Inbox
  if (typeof props.icon !== 'string') return props.icon
  const key = props.icon.replace(/^[a-z]+-/, '').toLowerCase()
  return ICON_MAP[key] ?? Inbox
})
</script>

<template>
  <Card class="p-8 text-center shadow-none">
    <component :is="resolvedIcon" class="mx-auto mb-3 size-12 text-muted-foreground" />
    <div class="mb-1 text-lg font-semibold">{{ title }}</div>
    <div v-if="subtitle" class="mb-4 text-sm text-muted-foreground">{{ subtitle }}</div>
    <slot />
  </Card>
</template>
