<script setup lang="ts">
import { type Component, computed } from 'vue'
import { RouterLink } from 'vue-router'
import { Activity, Clock, DollarSign, Layers, Server } from 'lucide-vue-next'
import { cn } from '@lib/utils'
import { Badge, type BadgeVariants } from '@ui/badge'
import { Card } from '@ui/card'

const props = withDefaults(
  defineProps<{
    title: string
    value: string | number
    subtitle?: string
    badge?: string
    icon?: string | Component
    color?: string
    to?: string
    size?: 'default' | 'compact'
  }>(),
  {
    size: 'default',
  },
)

type BadgeVariant = NonNullable<BadgeVariants['variant']>

const COLOR_MAP: Record<string, { icon: string; badge: BadgeVariant }> = {
  primary: { icon: 'bg-primary/15 text-primary', badge: 'default' },
  secondary: { icon: 'bg-secondary/15 text-secondary', badge: 'secondary' },
  success: { icon: 'bg-success/15 text-success', badge: 'success' },
  warning: { icon: 'bg-warning/15 text-warning', badge: 'warning' },
  info: { icon: 'bg-info/15 text-info', badge: 'info' },
  error: { icon: 'bg-destructive/15 text-destructive', badge: 'destructive' },
  destructive: { icon: 'bg-destructive/15 text-destructive', badge: 'destructive' },
}

const ICON_MAP: Record<string, Component> = {
  'currency-usd': DollarSign,
  'dollar-sign': DollarSign,
  'tray-full': Layers,
  layers: Layers,
  'cog-play': Server,
  server: Server,
  'clock-outline': Clock,
  clock: Clock,
}

const colorStyle = computed(() => COLOR_MAP[props.color ?? 'primary'] ?? COLOR_MAP.primary!)

const resolvedIcon = computed<Component | null>(() => {
  if (!props.icon) return null
  if (typeof props.icon !== 'string') return props.icon
  const key = props.icon.replace(/^[a-z]+-/, '').toLowerCase()
  return ICON_MAP[key] ?? Activity
})
</script>

<template>
  <component :is="to ? RouterLink : 'div'" :to="to" class="block h-full">
    <Card
      :class="
        cn(
          'flex h-full flex-col justify-between',
          size === 'compact' ? 'p-3' : 'p-4',
          to && 'transition-colors hover:border-primary/40 hover:bg-muted/40',
        )
      "
    >
      <div>
        <div
          :class="
            cn('flex items-center justify-between', size === 'compact' ? 'mb-1' : 'mb-2')
          "
        >
          <span class="text-sm text-muted-foreground">{{ title }}</span>
          <div
            v-if="resolvedIcon"
            :class="
              cn(
                'flex shrink-0 items-center justify-center rounded-full',
                size === 'compact' ? 'h-[30px] w-[30px]' : 'h-9 w-9',
                colorStyle.icon,
              )
            "
          >
            <component :is="resolvedIcon" :class="size === 'compact' ? 'size-4' : 'size-5'" />
          </div>
        </div>
        <div
          :class="cn('truncate font-bold', size === 'compact' ? 'text-base' : 'text-2xl')"
        >
          <slot name="value">{{ value }}</slot>
        </div>
      </div>

      <div
        v-if="subtitle || badge"
        class="mt-3 flex items-center justify-between gap-2 border-t pt-3"
      >
        <span v-if="subtitle" class="truncate text-xs text-muted-foreground">{{ subtitle }}</span>
        <Badge v-if="badge" :variant="colorStyle.badge" class="shrink-0">
          {{ badge }}
        </Badge>
      </div>
    </Card>
  </component>
</template>
