<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Loader2, Upload } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button, buttonVariants } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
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
const fileInputRef = ref<HTMLInputElement | null>(null)
const selectedFileName = ref('')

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

const loadKeyFile = async (file: File | null) => {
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

const onFileChange = async (event: Event) => {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0] ?? null
  selectedFileName.value = file?.name ?? ''
  await loadKeyFile(file)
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
  <Card class="p-4">
    <div class="mb-4 flex items-start justify-between gap-2">
      <div>
        <div class="text-lg font-semibold">Google Drive</div>
        <div class="text-xs text-muted-foreground">
          Finished videos are copied to your Drive. The app sees only the files it created.
        </div>
      </div>
      <Badge v-if="driveStore.status" :variant="connected ? 'success' : 'warning'">
        {{ connected ? 'Connected' : 'Not connected' }}
      </Badge>
    </div>

    <Alert v-if="driveStore.error" variant="destructive" class="mb-4 py-2">
      <AlertDescription>{{ driveStore.error }}</AlertDescription>
    </Alert>

    <div v-if="driveStore.status?.connectedAt" class="mb-4 text-sm">
      Connected on {{ formatDateTime(driveStore.status.connectedAt) }}
    </div>

    <template v-if="driveStore.status && !driveStore.status.hasClientId">
      <div
        v-for="step in steps"
        :key="step.title"
        class="mb-3 flex items-center justify-between gap-3"
      >
        <div>
          <div class="text-sm font-semibold">{{ step.title }}</div>
          <div class="text-xs text-muted-foreground">{{ step.text }}</div>
        </div>
        <a
          :href="step.link"
          target="_blank"
          rel="noopener noreferrer"
          :class="buttonVariants({ variant: 'secondary', size: 'sm' })"
        >
          Open
        </a>
      </div>
    </template>

    <div class="mb-4 text-sm">
      Authorized redirect URI of the <strong>Web application</strong> client:
      <code class="my-1 block break-all rounded bg-muted px-2 py-1 text-xs">{{ redirectUri }}</code>
      <Button type="button" variant="ghost" size="sm" @click="copyRedirectUri">Copy address</Button>
    </div>

    <FormField
      label="Downloaded key file (client_secret_....json)"
      html-for="drive-key-file"
      class="mb-4"
    >
      <input
        id="drive-key-file"
        ref="fileInputRef"
        type="file"
        accept=".json,application/json"
        class="sr-only"
        @change="onFileChange"
      />
      <div class="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" @click="fileInputRef?.click()">
          <Upload class="size-4" />
          Choose key file
        </Button>
        <span class="text-sm text-muted-foreground">
          {{ selectedFileName || 'No file selected' }}
        </span>
      </div>
    </FormField>

    <Alert
      v-if="keyFileNote"
      :variant="keyFileNote.ok ? 'success' : 'destructive'"
      class="mb-4 py-2"
    >
      <AlertDescription>{{ keyFileNote.text }}</AlertDescription>
    </Alert>

    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <FormField label="Google client ID" html-for="drive-client-id">
        <Input
          id="drive-client-id"
          v-model="clientId"
          name="drive-client-id"
          placeholder="....apps.googleusercontent.com"
          autocomplete="off"
        />
      </FormField>
      <FormField label="Google client secret" html-for="drive-client-secret">
        <Input
          id="drive-client-secret"
          v-model="clientSecret"
          name="drive-client-secret"
          type="password"
          autocomplete="new-password"
        />
      </FormField>
    </div>
    <div v-if="driveStore.status?.hasClientId" class="mt-2 text-xs text-muted-foreground">
      Leave both empty to use the stored client.
    </div>

    <div class="mt-4 flex gap-2 border-t pt-4">
      <Button
        type="button"
        :disabled="driveStore.busy || !canConnect"
        @click="handleConnect"
      >
        <Loader2 v-if="driveStore.busy" class="size-4 animate-spin" />
        {{ connected ? 'Replace' : 'Connect' }}
      </Button>
      <Button
        v-if="connected"
        type="button"
        variant="destructive"
        :disabled="driveStore.busy"
        @click="handleDisconnect"
      >
        Disconnect
      </Button>
    </div>
  </Card>
</template>
