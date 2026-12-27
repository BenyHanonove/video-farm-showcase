import { onUnmounted, ref } from 'vue'

// Safe interval poller that avoids overlapping requests and cleans up on unmount
export function usePolling(task: () => Promise<boolean>, intervalMs = 5000) {
  const active = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false

  const stop = () => {
    active.value = false
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const scheduleNext = () => {
    if (!active.value) return
    timer = setTimeout(async () => {
      if (!active.value || running) return
      running = true
      try {
        const shouldContinue = await task()
        if (!shouldContinue) {
          stop()
          return
        }
      } finally {
        running = false
      }
      scheduleNext()
    }, intervalMs)
  }

  const start = () => {
    if (active.value) return
    active.value = true
    scheduleNext()
  }

  onUnmounted(stop)

  return {
    active,
    start,
    stop,
  }
}
