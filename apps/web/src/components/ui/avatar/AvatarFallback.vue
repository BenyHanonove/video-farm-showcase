<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { AvatarFallback, type AvatarFallbackProps, useForwardProps } from 'reka-ui'
import { cn } from '@lib/utils'

const props = defineProps<AvatarFallbackProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = computed(() => {
  const { class: className, ...delegated } = props
  void className
  return delegated
})

const forwardedProps = useForwardProps(delegatedProps)
</script>

<template>
  <AvatarFallback
    v-bind="forwardedProps"
    :class="
      cn(
        'flex h-full w-full items-center justify-center bg-muted font-medium text-muted-foreground',
        props.class,
      )
    "
  >
    <slot />
  </AvatarFallback>
</template>
