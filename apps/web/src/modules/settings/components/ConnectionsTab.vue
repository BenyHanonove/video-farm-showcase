<script setup lang="ts">
import { onMounted, ref } from 'vue'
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
  <v-progress-linear v-if="settingsStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="settingsStore.error" type="error" variant="tonal" class="mb-4">
    {{ settingsStore.error }}
  </v-alert>

  <v-skeleton-loader
    v-if="settingsStore.loading && !settingsStore.userSettings && settingsStore.catalog.length === 0"
    type="card, article"
    class="rounded-lg mb-4"
  />

  <template v-else>
    <v-card class="pa-4 mb-4 d-flex flex-column justify-space-between">
      <div>
        <div class="d-flex align-start justify-space-between ga-2 mb-4">
          <div>
            <div class="text-h6 font-weight-bold">OpenRouter API Key</div>
            <div class="text-caption text-medium-emphasis">
              Stored encrypted in AWS (never cached in browser)
            </div>
          </div>
          <v-chip
            :color="settingsStore.keyStatus.configured ? 'success' : 'warning'"
            variant="tonal"
          >
            {{ settingsStore.keyStatus.configured ? 'Configured' : 'Not configured' }}
          </v-chip>
        </div>

        <v-row v-if="settingsStore.keyStatus.configured" dense class="mb-4">
          <v-col cols="6">
            <v-sheet color="background" rounded="lg" class="pa-3">
              <div class="text-caption text-medium-emphasis">Current Usage</div>
              <div class="text-h6 font-weight-bold mt-1">
                {{ formatUsd(settingsStore.keyStatus.usageUsd) }}
              </div>
            </v-sheet>
          </v-col>
          <v-col cols="6">
            <v-sheet color="background" rounded="lg" class="pa-3">
              <div class="text-caption text-medium-emphasis">Remaining Credit</div>
              <div class="text-h6 font-weight-bold mt-1">
                {{
                  settingsStore.keyStatus.remainingUsd === null
                    ? 'Unlimited'
                    : formatUsd(settingsStore.keyStatus.remainingUsd)
                }}
              </div>
            </v-sheet>
          </v-col>
        </v-row>

        <v-text-field
          v-model="apiKeyInput"
          label="OpenRouter API Key"
          type="password"
          placeholder="sk-or-v1-..."
          autocomplete="off"
        />
      </div>

      <div class="d-flex ga-2 pt-4 mt-4 border-t">
        <v-btn color="primary" :loading="busy" :disabled="!apiKeyInput.trim()" @click="handleSaveKey">
          Save Key
        </v-btn>
        <v-btn
          v-if="settingsStore.keyStatus.configured"
          color="error"
          variant="tonal"
          :loading="busy"
          @click="handleDeleteKey"
        >
          Delete Key
        </v-btn>
      </div>
    </v-card>

    <GoogleDriveCard />
  </template>
</template>
