<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { ProgressIndicator, ProgressRoot, type ProgressRootProps, useForwardProps } from 'reka-ui'
import { cn } from '@lib/utils'

const props = withDefaults(
  defineProps<ProgressRootProps & { class?: HTMLAttributes['class'] }>(),
  {
    modelValue: undefined,
    max: 100,
  },
)

const delegatedProps = computed(() => {
  const { class: className, ...delegated } = props
  void className
  return delegated
})

const forwardedProps = useForwardProps(delegatedProps)

const isIndeterminate = computed(
  () => props.modelValue === null || props.modelValue === undefined,
)

const percentage = computed(() => {
  if (isIndeterminate.value) {
    return 0
  }
  const max = props.max > 0 ? props.max : 100
  const value = props.modelValue ?? 0
  return Math.min(100, Math.max(0, (value / max) * 100))
})
</script>

<template>
  <ProgressRoot
    v-bind="forwardedProps"
    :class="cn('relative h-2 w-full overflow-hidden rounded-full bg-muted', props.class)"
  >
    <ProgressIndicator
      :class="
        cn(
          'h-full rounded-full bg-primary transition-all duration-300',
          isIndeterminate && 'indeterminate vf-progress-indeterminate',
        )
      "
      :style="isIndeterminate ? undefined : { width: `${percentage}%` }"
    />
  </ProgressRoot>
</template>
