<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { Clapperboard, Eye, EyeOff, Loader2, Lock, Mail } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { AuthStore } from '@auth/composables/auth.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { readDriveReturn } from '@settings/utils/driveReturn.util'
import { env } from '@env'

const router = useRouter()
const authStore = AuthStore()
const snackbar = SnackbarStore()

const email = ref('')
const password = ref('')
const showPassword = ref(false)

const handleSubmit = async () => {
  if (!email.value.trim() || !password.value) return
  const ok = await authStore.login(email.value, password.value)
  if (ok) {
    snackbar.success('Signed in successfully')
    // Finish a Google Drive link that the login interrupted
    await router.push(readDriveReturn() ? '/dashboard/settings' : '/dashboard')
  }
}
</script>

<template>
  <main class="flex min-h-screen items-center justify-center p-4">
    <Card class="w-full max-w-[420px] p-6">
      <div class="mb-6 flex flex-col items-center text-center">
        <div
          class="mb-3 flex h-[52px] w-[52px] items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <Clapperboard class="size-7" />
        </div>
        <h1 class="text-2xl font-bold">Video Farm</h1>
        <p class="mt-1 text-sm text-muted-foreground">
          Sign in with your Cognito owner account ({{ env.stage }})
        </p>
      </div>

      <Alert v-if="authStore.error" variant="destructive" class="mb-4 py-2">
        <AlertDescription>{{ authStore.error }}</AlertDescription>
      </Alert>

      <form @submit.prevent="handleSubmit">
        <FormField label="Email" html-for="login-email" required class="mb-4">
          <div class="relative">
            <Mail class="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input
              id="login-email"
              v-model="email"
              type="email"
              autocomplete="username"
              required
              class="pl-9"
            />
          </div>
        </FormField>

        <FormField label="Password" html-for="login-password" required class="mb-6">
          <div class="relative">
            <Lock class="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input
              id="login-password"
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              required
              class="pr-9 pl-9"
            />
            <button
              type="button"
              class="absolute top-2.5 right-2.5 text-muted-foreground hover:text-foreground"
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" class="size-4" />
              <Eye v-else class="size-4" />
            </button>
          </div>
        </FormField>

        <Button type="submit" size="lg" class="w-full" :disabled="authStore.loading">
          <Loader2 v-if="authStore.loading" class="size-4 animate-spin" />
          Sign In
        </Button>
      </form>
    </Card>
  </main>
</template>
