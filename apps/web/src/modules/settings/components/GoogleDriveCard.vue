<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { DriveStore } from '@settings/composables/drive.store'
import { redirectTo } from '@settings/utils/redirect.util'
import { parseDriveKeyFile } from '@settings/utils/driveKeyFile.util'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatDateTime } from '@shared/utils/formatters.util'

const driveStore = DriveStore()
const snackbar = SnackbarStore()

const clientId = ref('')
const clientSecret = ref('')

// Google sends the user back to this page, so exactly this address must be registered there
const redirectUri = new URL(`${import.meta.env.BASE_URL}dashboard/settings`, window.location.origin).href

// What the owner does once in Google, in order
const steps = [
  {
    title: '1. Turn on the Drive API',
    text: 'Create a project (or pick one) and press Enable.',
    link: 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
  },
  {
    title: '2. Publish the consent screen',
    text: 'Choose External, then press Publish app. In testing mode the link expires after 7 days.',
    link: 'https://console.cloud.google.com/auth/audience',
  },
  {
    title: '3. Create the client',
    text: 'Type: Web application. Add the address below under Authorized redirect URIs, then download the JSON.',
    link: 'https://console.cloud.google.com/auth/clients',
  },
]

const keyFileNote = ref<{ ok: boolean; text: string } | null>(null)

const connected = computed(() => driveStore.status?.connected ?? false)
const typed = computed(() => [clientId.value, clientSecret.value].filter((value) => value.trim()).length)
// Both fields, or none when a client is already stored
const canConnect = computed(
  () => typed.value === 2 || (typed.value === 0 && (driveStore.status?.hasClientId ?? false)),
)

const showError = () => {
  if (driveStore.error) snackbar.error(driveStore.error)
}

const copyRedirectUri = async () => {
  try {
    await navigator.clipboard.writeText(redirectUri)
    snackbar.success('Address copied')
  } catch {
    snackbar.error('Copying failed, select the address and copy it')
  }
}

const loadKeyFile = async (chosen: File | File[] | null) => {
  const file = Array.isArray(chosen) ? chosen[0] : chosen
  if (!file) return
  const parsed = parseDriveKeyFile(await file.text())
  if ('problem' in parsed) {
    keyFileNote.value = { ok: false, text: parsed.problem }
    return
  }
  clientId.value = parsed.clientId
  clientSecret.value = parsed.clientSecret
  keyFileNote.value = { ok: true, text: 'Key file loaded. Press Connect.' }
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

    <template v-if="driveStore.status && !driveStore.status.hasClientId">
      <div v-for="step in steps" :key="step.title" class="d-flex align-center justify-space-between ga-3 mb-3">
        <div>
          <div class="text-body-2 font-weight-bold">{{ step.title }}</div>
          <div class="text-caption text-medium-emphasis">{{ step.text }}</div>
        </div>
        <v-btn :href="step.link" target="_blank" rel="noopener noreferrer" variant="tonal" size="small">Open</v-btn>
      </div>
    </template>

    <div class="text-body-2 mb-4">
      Authorized redirect URI of the <strong>Web application</strong> client:
      <code class="d-block my-1">{{ redirectUri }}</code>
      <v-btn variant="text" size="small" @click="copyRedirectUri">Copy address</v-btn>
    </div>

    <v-file-input
      label="Downloaded key file (client_secret_....json)"
      accept="application/json,.json"
      @update:model-value="loadKeyFile"
    />
    <v-alert
      v-if="keyFileNote"
      :type="keyFileNote.ok ? 'success' : 'error'"
      variant="tonal"
      density="compact"
      class="mb-4"
    >
      {{ keyFileNote.text }}
    </v-alert>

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
