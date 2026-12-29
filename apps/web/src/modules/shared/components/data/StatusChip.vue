<script setup lang="ts">
import { computed } from 'vue'
import { Badge, type BadgeVariants } from '@ui/badge'

const props = defineProps<{
  status: string
}>()

type StatusVariant = NonNullable<BadgeVariants['variant']>

const STATUS_COLORS: Record<string, StatusVariant> = {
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
  archived: 'muted',
  generating: 'secondary',
  revising: 'secondary',
  queued: 'secondary',
  preparing: 'secondary',
  rendering: 'secondary',
  archiving: 'secondary',
  running: 'secondary',
  draft: 'default',
  none: 'default',
  rejected: 'destructive',
  failed: 'destructive',
  revoked: 'destructive',
}

const badgeVariant = computed<StatusVariant>(() => STATUS_COLORS[props.status] ?? 'default')
const label = computed(() => props.status.replace(/_/g, ' '))
</script>

<template>
  <Badge :variant="badgeVariant" class="capitalize">
    {{ label }}
  </Badge>
</template>
