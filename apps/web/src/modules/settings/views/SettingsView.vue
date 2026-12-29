<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import GoogleDriveCard from '@settings/components/GoogleDriveCard.vue'
import { SettingsStore } from '@settings/composables/settings.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { MODEL_CAPABILITIES, type ModelCapability } from '@settings/types/ISettings.types'
import { formatUsd } from '@shared/utils/formatters.util'

const settingsStore = SettingsStore()
const snackbar = SnackbarStore()

const apiKeyInput = ref('')
const textModelId = ref('')
const imageModelId = ref('')
const speechModelId = ref('')
const speechVoice = ref('')
const videoModelId = ref('')

const capabilityFilter = ref<'all' | ModelCapability>('all')
const catalogModelId = ref('')
const catalogName = ref('')
const catalogCapability = ref<ModelCapability>('text')
const catalogEnabled = ref(true)
const busy = ref(false)

watch(
  () => settingsStore.userSettings,
  (s) => {
    if (!s) return
    textModelId.value = s.textModelId ?? ''
    imageModelId.value = s.imageModelId ?? ''
    speechModelId.value = s.speechModelId ?? ''
    speechVoice.value = s.speechVoice ?? ''
    videoModelId.value = s.videoModelId ?? ''
  },
  { immediate: true },
)

const filteredCatalog = computed(() => {
  if (capabilityFilter.value === 'all') return settingsStore.catalog
  return settingsStore.catalog.filter((m) => m.capability === capabilityFilter.value)
})

const catalogHeaders = [
  { title: 'Model ID', key: 'modelId' },
  { title: 'Name', key: 'name' },
  { title: 'Capability', key: 'capability' },
  { title: 'Status', key: 'enabled' },
]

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

const handleSaveModels = async () => {
  const payload = {
    ...(textModelId.value.trim() ? { textModelId: textModelId.value.trim() } : {}),
    ...(imageModelId.value.trim() ? { imageModelId: imageModelId.value.trim() } : {}),
    ...(speechModelId.value.trim() ? { speechModelId: speechModelId.value.trim() } : {}),
    ...(speechVoice.value.trim() ? { speechVoice: speechVoice.value.trim() } : {}),
    ...(videoModelId.value.trim() ? { videoModelId: videoModelId.value.trim() } : {}),
  }
  if (Object.keys(payload).length === 0) return

  busy.value = true
  const ok = await settingsStore.saveUserModels(payload)
  busy.value = false
  if (ok) snackbar.success('Default models updated')
  else if (settingsStore.error) snackbar.error(settingsStore.error)
}

const handleAddCatalog = async () => {
  if (!catalogModelId.value.trim()) return
  busy.value = true
  const ok = await settingsStore.saveCatalogModel({
    modelId: catalogModelId.value.trim(),
    capability: catalogCapability.value,
    ...(catalogName.value.trim() ? { name: catalogName.value.trim() } : {}),
    enabled: catalogEnabled.value,
  })
  busy.value = false
  if (ok) {
    snackbar.success('Catalog model saved')
    catalogModelId.value = ''
    catalogName.value = ''
  } else if (settingsStore.error) {
    snackbar.error(settingsStore.error)
  }
}

onMounted(() => {
  if (!settingsStore.userSettings && settingsStore.catalog.length === 0 && !settingsStore.loading) {
    void settingsStore.fetchAll()
  }
})
</script>

<template>
  <PageHeader title="Settings" subtitle="Manage your OpenRouter API key, Google Drive, active models, and model catalog" />

  <v-progress-linear v-if="settingsStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="settingsStore.error" type="error" variant="tonal" class="mb-4">
    {{ settingsStore.error }}
  </v-alert>

  <v-row
    v-if="settingsStore.loading && !settingsStore.userSettings && settingsStore.catalog.length === 0"
    align="stretch"
    class="mb-4"
  >
    <v-col cols="12" lg="6">
      <v-skeleton-loader type="card, article" class="rounded-lg" />
    </v-col>
    <v-col cols="12" lg="6">
      <v-skeleton-loader type="card, article" class="rounded-lg" />
    </v-col>
    <v-col cols="12">
      <v-skeleton-loader type="table-heading, table-row@5" class="rounded-lg" />
    </v-col>
  </v-row>

  <template v-else>
    <!-- Equal-height Top Pair -->
    <v-row align="stretch" class="mb-4">
      <v-col cols="12" lg="6">
        <v-card class="pa-4 d-flex flex-column justify-space-between" height="100%">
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
      </v-col>

      <v-col cols="12" lg="6">
        <v-card class="pa-4 d-flex flex-column justify-space-between" height="100%">
          <div>
            <div class="mb-4">
              <div class="text-h6 font-weight-bold">Active Default Models</div>
              <div class="text-caption text-medium-emphasis">
                Used across all channels unless overridden per step
              </div>
            </div>
            <v-row dense>
              <v-col cols="12" sm="6">
                <v-text-field v-model="textModelId" label="Text Model ID" class="mb-2" />
              </v-col>
              <v-col cols="12" sm="6">
                <v-text-field v-model="imageModelId" label="Image Model ID" class="mb-2" />
              </v-col>
              <v-col cols="12" sm="6">
                <v-text-field v-model="speechModelId" label="Speech Model ID" class="mb-2" />
              </v-col>
              <v-col cols="12" sm="6">
                <v-text-field v-model="speechVoice" label="Speech Voice" class="mb-2" />
              </v-col>
              <v-col cols="12">
                <v-text-field v-model="videoModelId" label="Video Clip Model ID" />
              </v-col>
            </v-row>
          </div>

          <div class="d-flex justify-end pt-4 mt-4 border-t">
            <v-btn color="primary" :loading="busy" @click="handleSaveModels">Save Defaults</v-btn>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <GoogleDriveCard class="mb-4" />

    <!-- Model Catalog -->
    <v-card class="pa-4">
      <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
        <div>
          <div class="text-h6 font-weight-bold">Model Catalog</div>
          <div class="text-caption text-medium-emphasis">Available models tagged by capability</div>
        </div>
        <v-chip-group v-model="capabilityFilter" mandatory color="primary">
          <v-chip value="all" variant="tonal">All</v-chip>
          <v-chip v-for="cap in MODEL_CAPABILITIES" :key="cap" :value="cap" variant="tonal" class="text-capitalize">
            {{ cap }}
          </v-chip>
        </v-chip-group>
      </div>

      <v-data-table :headers="catalogHeaders" :items="filteredCatalog" density="comfortable" class="mb-6">
        <template #item.capability="{ item }">
          <v-chip size="small" variant="tonal" color="primary" class="text-capitalize">
            {{ item.capability }}
          </v-chip>
        </template>
        <template #item.enabled="{ item }">
          <v-chip :color="item.enabled ? 'success' : 'default'" size="small" variant="tonal">
            {{ item.enabled ? 'Enabled' : 'Disabled' }}
          </v-chip>
        </template>
      </v-data-table>

      <v-divider class="mb-4" />
      <div class="text-subtitle-2 font-weight-bold mb-3">Add or Update Catalog Entry</div>
      <v-row dense>
        <v-col cols="12" sm="4">
          <v-text-field v-model="catalogModelId" label="Model ID" placeholder="openai/gpt-4.1" />
        </v-col>
        <v-col cols="12" sm="3">
          <v-text-field v-model="catalogName" label="Display Name (optional)" />
        </v-col>
        <v-col cols="12" sm="3">
          <v-select v-model="catalogCapability" :items="[...MODEL_CAPABILITIES]" label="Capability" />
        </v-col>
        <v-col cols="12" sm="2" class="d-flex align-center">
          <v-switch v-model="catalogEnabled" label="Enabled" color="primary" hide-details />
        </v-col>
      </v-row>
      <div class="d-flex justify-end mt-3">
        <v-btn color="primary" :loading="busy" :disabled="!catalogModelId.trim()" @click="handleAddCatalog">
          Save Catalog Entry
        </v-btn>
      </div>
    </v-card>
  </template>
</template>
