<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { computed } from 'vue'
import { AvatarImage, type AvatarImageProps, useForwardProps } from 'reka-ui'
import { cn } from '@lib/utils'

const props = defineProps<AvatarImageProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = computed(() => {
  const { class: className, ...delegated } = props
  void className
  return delegated
})

const forwardedProps = useForwardProps(delegatedProps)
</script>

<template>
  <AvatarImage v-bind="forwardedProps" :class="cn('h-full w-full object-cover', props.class)" />
</template>
