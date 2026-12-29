<script setup lang="ts">
import { ref } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Separator } from '@ui/separator'
import { Skeleton } from '@ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ui/table'
import { ChannelsStore } from '@channels/composables/channels.store'
import { MODEL_STEPS, type ModelStep, type ProviderName } from '@channels/types/IChannel.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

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

const PROVIDERS: readonly ProviderName[] = ['openrouter', 'mock']

const setStep = (value: AcceptableValue) => {
  if (typeof value === 'string' && MODEL_STEPS.includes(value as ModelStep)) {
    selectedStep.value = value as ModelStep
  }
}

const setProvider = (value: AcceptableValue) => {
  if (value === 'openrouter' || value === 'mock') {
    provider.value = value
  }
}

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
  <Card class="p-4">
    <div class="mb-4 text-lg font-bold">Per-Step Model Overrides</div>

    <div
      v-if="channelsStore.loadingModels && channelsStore.channelModels.length === 0"
      class="mb-6 flex flex-col gap-2"
    >
      <Skeleton class="h-10 w-full rounded-lg" />
      <Skeleton v-for="n in 4" :key="n" class="h-10 w-full rounded-lg" />
    </div>

    <div v-else class="mb-6 rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Step</TableHead>
            <TableHead>Provider</TableHead>
            <TableHead>Model</TableHead>
            <TableHead>Fallback</TableHead>
            <TableHead>Source</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-if="channelsStore.channelModels.length === 0">
            <TableCell colspan="5" class="py-6 text-center text-sm text-muted-foreground">
              No model overrides configured
            </TableCell>
          </TableRow>
          <TableRow v-for="item in channelsStore.channelModels" :key="item.step">
            <TableCell class="font-medium">{{ item.step }}</TableCell>
            <TableCell>{{ item.provider }}</TableCell>
            <TableCell class="font-mono text-xs">{{ item.model }}</TableCell>
            <TableCell class="font-mono text-xs">{{ item.fallbackModel ?? '—' }}</TableCell>
            <TableCell>
              <Badge>{{ item.source ?? 'default' }}</Badge>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <Separator class="mb-4" />
    <div class="mb-3 text-sm font-bold">Set Channel Override</div>

    <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
      <FormField label="Step" html-for="channel-model-step">
        <Select :model-value="selectedStep" @update:model-value="setStep">
          <SelectTrigger id="channel-model-step">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="step in MODEL_STEPS" :key="step" :value="step">
              {{ step }}
            </SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField label="Provider" html-for="channel-model-provider">
        <Select :model-value="provider" @update:model-value="setProvider">
          <SelectTrigger id="channel-model-provider">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="item in PROVIDERS" :key="item" :value="item">
              {{ item }}
            </SelectItem>
          </SelectContent>
        </Select>
      </FormField>

      <FormField label="Model ID" html-for="channel-model-id">
        <Input
          id="channel-model-id"
          v-model="modelId"
          placeholder="anthropic/claude-sonnet-4"
        />
      </FormField>

      <FormField label="Fallback Model (optional)" html-for="channel-fallback-model">
        <Input id="channel-fallback-model" v-model="fallbackModel" />
      </FormField>
    </div>

    <div class="mt-3 flex justify-end">
      <Button type="button" :disabled="saving || !modelId.trim()" @click="handleSave">
        <Loader2 v-if="saving" class="size-4 animate-spin" />
        Save Override
      </Button>
    </div>
  </Card>
</template>
