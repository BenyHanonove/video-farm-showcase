<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Progress } from '@ui/progress'
import { Skeleton } from '@ui/skeleton'
import GoogleDriveCard from '@settings/components/GoogleDriveCard.vue'
import { SettingsStore } from '@settings/composables/settings.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { formatUsd } from '@shared/utils/formatters.util'

const settingsStore = SettingsStore()
const snackbar = SnackbarStore()

const apiKeyInput = ref('')
const busy = ref(false)

const handleSaveKey = async () => {
  const key = apiKeyInput.value.trim()
  if (!key) return
  busy.value = true
  const ok = await settingsStore.saveOpenRouterKey(key)
  apiKeyInput.value = ''
  busy.value = false
  if (ok) snackbar.success('OpenRouter API key saved')
  else if (settingsStore.error) snackbar.error(settingsStore.error)
}

const handleDeleteKey = async () => {
  busy.value = true
  const ok = await settingsStore.deleteOpenRouterKey()
  busy.value = false
  if (ok) snackbar.info('OpenRouter API key removed')
  else if (settingsStore.error) snackbar.error(settingsStore.error)
}

onMounted(() => {
  if (!settingsStore.userSettings && settingsStore.catalog.length === 0 && !settingsStore.loading) {
    void settingsStore.fetchAll()
  }
})
</script>

<template>
  <Progress v-if="settingsStore.loading" class="mb-4" />

  <Alert v-if="settingsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ settingsStore.error }}</AlertDescription>
  </Alert>

  <Skeleton
    v-if="settingsStore.loading && !settingsStore.userSettings && settingsStore.catalog.length === 0"
    class="mb-4 h-64 w-full rounded-xl"
  />

  <template v-else>
    <Card class="mb-4 flex flex-col justify-between p-4">
      <div>
        <div class="mb-4 flex items-start justify-between gap-2">
          <div>
            <div class="text-lg font-semibold">OpenRouter API Key</div>
            <div class="text-xs text-muted-foreground">
              Stored encrypted in AWS (never cached in browser)
            </div>
          </div>
          <Badge :variant="settingsStore.keyStatus.configured ? 'success' : 'warning'">
            {{ settingsStore.keyStatus.configured ? 'Configured' : 'Not configured' }}
          </Badge>
        </div>

        <div v-if="settingsStore.keyStatus.configured" class="mb-4 grid grid-cols-2 gap-3">
          <div class="rounded-lg border bg-muted/40 p-3">
            <div class="text-xs text-muted-foreground">Current Usage</div>
            <div class="mt-1 text-lg font-semibold">
              {{ formatUsd(settingsStore.keyStatus.usageUsd) }}
            </div>
          </div>
          <div class="rounded-lg border bg-muted/40 p-3">
            <div class="text-xs text-muted-foreground">Remaining Credit</div>
            <div class="mt-1 text-lg font-semibold">
              {{
                settingsStore.keyStatus.remainingUsd === null
                  ? 'Unlimited'
                  : formatUsd(settingsStore.keyStatus.remainingUsd)
              }}
            </div>
          </div>
        </div>

        <FormField label="OpenRouter API Key" html-for="openrouter-api-key">
          <Input
            id="openrouter-api-key"
            v-model="apiKeyInput"
            type="password"
            placeholder="sk-or-v1-..."
            autocomplete="off"
          />
        </FormField>
      </div>

      <div class="mt-4 flex gap-2 border-t pt-4">
        <Button type="button" :disabled="busy || !apiKeyInput.trim()" @click="handleSaveKey">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Save Key
        </Button>
        <Button
          v-if="settingsStore.keyStatus.configured"
          type="button"
          variant="destructive"
          :disabled="busy"
          @click="handleDeleteKey"
        >
          Delete Key
        </Button>
      </div>
    </Card>

    <GoogleDriveCard />
  </template>
</template>
