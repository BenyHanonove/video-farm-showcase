<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { Separator as RekaSeparator, type SeparatorProps } from 'reka-ui'
import { cn } from '@lib/utils'

const props = withDefaults(
  defineProps<SeparatorProps & { class?: HTMLAttributes['class'] }>(),
  {
    orientation: 'horizontal',
    decorative: true,
  },
)

const delegatedProps = computed(() => {
  const { class: className, ...delegated } = props
  void className
  return delegated
})
</script>

<template>
  <RekaSeparator
    v-bind="delegatedProps"
    :class="
      cn(
        'shrink-0 bg-border',
        props.orientation === 'vertical' ? 'h-full w-px' : 'h-px w-full',
        props.class,
      )
    "
  />
</template>
