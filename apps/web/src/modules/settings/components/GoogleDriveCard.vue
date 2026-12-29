<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { DriveStore } from '@settings/composables/drive.store'
import { redirectTo } from '@settings/utils/redirect.util'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatDateTime } from '@shared/utils/formatters.util'

const driveStore = DriveStore()
const snackbar = SnackbarStore()

const clientId = ref('')
const clientSecret = ref('')

// Google sends the user back to this page, so exactly this address must be registered there
const redirectUri = new URL(`${import.meta.env.BASE_URL}dashboard/settings`, window.location.origin).href

const connected = computed(() => driveStore.status?.connected ?? false)
const typed = computed(() => [clientId.value, clientSecret.value].filter((value) => value.trim()).length)
// Both fields, or none when a client is already stored
const canConnect = computed(
  () => typed.value === 2 || (typed.value === 0 && (driveStore.status?.hasClientId ?? false)),
)

const showError = () => {
  if (driveStore.error) snackbar.error(driveStore.error)
}

const handleConnect = async () => {
  const client =
    typed.value === 2 ? { clientId: clientId.value.trim(), clientSecret: clientSecret.value.trim() } : {}
  const consentUrl = await driveStore.authorize({ redirectUri, ...client })
  if (!consentUrl) return showError()
  clientSecret.value = ''
  redirectTo(consentUrl)
}

const handleDisconnect = async () => {
  if (await driveStore.disconnect()) snackbar.info('Google Drive disconnected')
  else showError()
}

onMounted(async () => {
  const result = await driveStore.finishReturn()
  if (result === 'connected') {
    snackbar.success('Google Drive connected')
    return
  }
  if (result === 'failed') showError()
  await driveStore.fetchStatus()
})
</script>

<template>
  <v-card class="pa-4">
    <div class="d-flex align-start justify-space-between ga-2 mb-4">
      <div>
        <div class="text-h6 font-weight-bold">Google Drive</div>
        <div class="text-caption text-medium-emphasis">
          Finished videos are copied to your Drive. The app sees only the files it created.
        </div>
      </div>
      <v-chip v-if="driveStore.status" :color="connected ? 'success' : 'warning'" variant="tonal">
        {{ connected ? 'Connected' : 'Not connected' }}
      </v-chip>
    </div>

    <v-alert v-if="driveStore.error" type="error" variant="tonal" density="compact" class="mb-4">
      {{ driveStore.error }}
    </v-alert>

    <div v-if="driveStore.status?.connectedAt" class="text-body-2 mb-4">
      Connected on {{ formatDateTime(driveStore.status.connectedAt) }}
    </div>

    <div class="text-body-2 mb-4">
      In Google Cloud, create an OAuth client of type <strong>Web application</strong> and add this authorized
      redirect URI:
      <code class="d-block mt-1">{{ redirectUri }}</code>
    </div>

    <v-row dense>
      <v-col cols="12" sm="6">
        <v-text-field
          v-model="clientId"
          name="drive-client-id"
          label="Google client ID"
          placeholder="....apps.googleusercontent.com"
          autocomplete="off"
        />
      </v-col>
      <v-col cols="12" sm="6">
        <v-text-field
          v-model="clientSecret"
          name="drive-client-secret"
          label="Google client secret"
          type="password"
          autocomplete="new-password"
        />
      </v-col>
    </v-row>
    <div v-if="driveStore.status?.hasClientId" class="text-caption text-medium-emphasis">
      Leave both empty to use the stored client.
    </div>

    <div class="d-flex ga-2 pt-4 mt-4 border-t">
      <v-btn color="primary" :loading="driveStore.busy" :disabled="!canConnect" @click="handleConnect">
        {{ connected ? 'Replace' : 'Connect' }}
      </v-btn>
      <v-btn v-if="connected" color="error" variant="tonal" :loading="driveStore.busy" @click="handleDisconnect">
        Disconnect
      </v-btn>
    </div>
  </v-card>
</template>
