<script setup lang="ts">
import { type Component, onBeforeUnmount, watch } from 'vue'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next'
import { cn } from '@lib/utils'
import { Button } from '@ui/button'
import { SnackbarStore, type SnackbarColor } from '@shared/composables/snackbar.store'

const snackbar = SnackbarStore()

const COLOR_CLASSES: Record<SnackbarColor, string> = {
  success: 'border-success/40 bg-success/15 text-success',
  error: 'border-destructive/40 bg-destructive/15 text-destructive',
  warning: 'border-warning/40 bg-warning/15 text-warning',
  info: 'border-info/40 bg-info/15 text-info',
}

const COLOR_ICONS: Record<SnackbarColor, Component> = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
}

let timer: ReturnType<typeof setTimeout> | null = null

const clearTimer = () => {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

watch(
  [() => snackbar.show, () => snackbar.message, () => snackbar.timeout, () => snackbar.color],
  ([show]) => {
    clearTimer()
    if (show && snackbar.timeout > 0) {
      timer = setTimeout(() => {
        snackbar.close()
      }, snackbar.timeout)
    }
  },
  { immediate: true },
)

onBeforeUnmount(clearTimer)
</script>

<template>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="translate-y-2 opacity-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="translate-y-2 opacity-0"
  >
    <div
      v-if="snackbar.show"
      role="status"
      aria-live="polite"
      class="fixed right-4 bottom-4 z-50 w-full max-w-sm rounded-lg bg-card shadow-lg"
    >
      <div
        :class="
          cn(
            'flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-medium',
            COLOR_CLASSES[snackbar.color],
          )
        "
      >
        <component :is="COLOR_ICONS[snackbar.color]" class="size-4 shrink-0" />
        <span class="min-w-0 flex-1 break-words text-foreground">{{ snackbar.message }}</span>
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label="Close notification"
          @click="snackbar.close()"
        >
          <X class="size-4" />
        </Button>
      </div>
    </div>
  </Transition>
</template>
