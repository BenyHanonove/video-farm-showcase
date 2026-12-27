<script setup lang="ts">
import { ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { MODEL_STEPS, type ModelStep, type ProviderName } from '@channels/types/IChannel.types'

const props = defineProps<{
  channelId: string
}>()

const channelsStore = ChannelsStore()
const snackbar = SnackbarStore()

const selectedStep = ref<ModelStep>('script')
const provider = ref<ProviderName>('openrouter')
const modelId = ref('')
const fallbackModel = ref('')
const saving = ref(false)

const headers = [
  { title: 'Step', key: 'step' },
  { title: 'Provider', key: 'provider' },
  { title: 'Model', key: 'model' },
  { title: 'Fallback', key: 'fallbackModel' },
  { title: 'Source', key: 'source' },
]

const handleSave = async () => {
  if (!modelId.value.trim()) return
  saving.value = true
  const ok = await channelsStore.setChannelModel(props.channelId, selectedStep.value, {
    provider: provider.value,
    model: modelId.value.trim(),
    params: {},
    ...(fallbackModel.value.trim() ? { fallbackModel: fallbackModel.value.trim() } : {}),
  })
  saving.value = false

  if (ok) {
    snackbar.success(`Updated model override for "${selectedStep.value}"`)
    modelId.value = ''
    fallbackModel.value = ''
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}
</script>

<template>
  <v-card class="pa-4">
    <div class="text-h6 font-weight-bold mb-4">Per-Step Model Overrides</div>

    <v-skeleton-loader
      v-if="channelsStore.loadingModels && channelsStore.channelModels.length === 0"
      type="table-heading, table-row@4"
      class="mb-6"
    />

    <v-data-table
      v-else
      :headers="headers"
      :items="channelsStore.channelModels"
      :loading="channelsStore.loadingModels"
      density="comfortable"
      class="mb-6"
    >
      <template #item.source="{ item }">
        <v-chip size="x-small" variant="tonal" color="primary">{{ item.source ?? 'default' }}</v-chip>
      </template>
      <template #item.fallbackModel="{ item }">
        {{ item.fallbackModel ?? '—' }}
      </template>
    </v-data-table>

    <v-divider class="mb-4" />
    <div class="text-subtitle-2 font-weight-bold mb-3">Set Channel Override</div>

    <v-row dense>
      <v-col cols="12" sm="3">
        <v-select v-model="selectedStep" :items="[...MODEL_STEPS]" label="Step" />
      </v-col>
      <v-col cols="12" sm="3">
        <v-select v-model="provider" :items="['openrouter', 'mock']" label="Provider" />
      </v-col>
      <v-col cols="12" sm="3">
        <v-text-field v-model="modelId" label="Model ID" placeholder="anthropic/claude-sonnet-4" />
      </v-col>
      <v-col cols="12" sm="3">
        <v-text-field v-model="fallbackModel" label="Fallback Model (optional)" />
      </v-col>
    </v-row>
    <div class="d-flex justify-end mt-3">
      <v-btn color="primary" :loading="saving" :disabled="!modelId.trim()" @click="handleSave">
        Save Override
      </v-btn>
    </div>
  </v-card>
</template>
