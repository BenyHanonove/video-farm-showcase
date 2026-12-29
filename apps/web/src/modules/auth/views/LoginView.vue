<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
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
  <v-main>
    <v-container class="fill-height d-flex align-center justify-center">
      <v-card width="100%" max-width="420" class="pa-6">
        <div class="d-flex flex-column align-center text-center mb-6">
          <v-avatar color="primary" size="52" class="mb-3">
            <v-icon icon="mdi-video-vintage" size="28" />
          </v-avatar>
          <h1 class="text-h5 font-weight-bold">Video Farm</h1>
          <p class="text-body-2 text-medium-emphasis mt-1 mb-0">
            Sign in with your Cognito owner account ({{ env.stage }})
          </p>
        </div>

        <v-alert
          v-if="authStore.error"
          type="error"
          variant="tonal"
          density="compact"
          class="mb-4"
        >
          {{ authStore.error }}
        </v-alert>

        <v-form @submit.prevent="handleSubmit">
          <v-text-field
            v-model="email"
            label="Email"
            type="email"
            prepend-inner-icon="mdi-email-outline"
            autocomplete="username"
            required
            class="mb-4"
          />

          <v-text-field
            v-model="password"
            label="Password"
            :type="showPassword ? 'text' : 'password'"
            prepend-inner-icon="mdi-lock-outline"
            :append-inner-icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
            autocomplete="current-password"
            required
            class="mb-6"
            @click:append-inner="showPassword = !showPassword"
          />

          <v-btn
            type="submit"
            color="primary"
            block
            size="large"
            :loading="authStore.loading"
          >
            Sign In
          </v-btn>
        </v-form>
      </v-card>
    </v-container>
  </v-main>
</template>
