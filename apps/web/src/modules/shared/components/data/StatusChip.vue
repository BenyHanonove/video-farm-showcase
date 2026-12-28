<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  status: string
}>()

const STATUS_COLORS: Record<string, string> = {
  active: 'success',
  approved: 'success',
  published: 'success',
  done: 'success',
  linked: 'success',
  ready: 'info',
  pending_review: 'warning',
  awaiting_script_approval: 'warning',
  awaiting_approval: 'warning',
  changes_requested: 'warning',
  paused: 'warning',
  archived: 'grey',
  generating: 'secondary',
  revising: 'secondary',
  queued: 'secondary',
  preparing: 'secondary',
  rendering: 'secondary',
  archiving: 'secondary',
  running: 'secondary',
  draft: 'default',
  none: 'default',
  rejected: 'error',
  failed: 'error',
  revoked: 'error',
}

const chipColor = computed(() => STATUS_COLORS[props.status] ?? 'default')
const label = computed(() => props.status.replace(/_/g, ' '))
</script>

<template>
  <v-chip :color="chipColor" size="small" variant="tonal" class="text-capitalize font-weight-medium">
    {{ label }}
  </v-chip>
</template>
