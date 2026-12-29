<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { Label } from '@ui/label'
import { cn } from '@lib/utils'

const props = defineProps<{
  label?: string
  htmlFor?: string
  hint?: string
  error?: string
  required?: boolean
  class?: HTMLAttributes['class']
}>()
</script>

<template>
  <div :class="cn('flex flex-col gap-1.5', props.class)">
    <Label v-if="label" :for="htmlFor" class="flex items-center gap-1">
      <span>{{ label }}</span>
      <span v-if="required" class="text-destructive" aria-hidden="true">*</span>
    </Label>
    <slot />
    <p v-if="error" class="text-xs text-destructive" role="alert">
      {{ error }}
    </p>
    <p v-else-if="hint" class="text-xs text-muted-foreground">
      {{ hint }}
    </p>
  </div>
</template>
