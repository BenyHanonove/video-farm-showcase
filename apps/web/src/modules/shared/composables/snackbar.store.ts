import { defineStore } from 'pinia'
import { ref } from 'vue'

export type SnackbarColor = 'success' | 'error' | 'warning' | 'info'

// Global toast/snackbar notification store
export const SnackbarStore = defineStore('snackbar', () => {
  const show = ref(false)
  const message = ref('')
  const color = ref<SnackbarColor>('info')
  const timeout = ref(4000)

  const notify = (text: string, type: SnackbarColor = 'info', ms = 4000) => {
    message.value = text
    color.value = type
    timeout.value = ms
    show.value = true
  }

  const success = (text: string) => notify(text, 'success')
  const error = (text: string) => notify(text, 'error', 6000)
  const warning = (text: string) => notify(text, 'warning')
  const info = (text: string) => notify(text, 'info')
  const close = () => {
    show.value = false
  }

  return {
    show,
    message,
    color,
    timeout,
    notify,
    success,
    error,
    warning,
    info,
    close,
  }
})
