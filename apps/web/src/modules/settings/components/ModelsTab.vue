<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Label } from '@ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Separator } from '@ui/separator'
import { Skeleton } from '@ui/skeleton'
import { Switch } from '@ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@ui/table'
import { SettingsStore } from '@settings/composables/settings.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { MODEL_CAPABILITIES, type ModelCapability } from '@settings/types/ISettings.types'

const settingsStore = SettingsStore()
const snackbar = SnackbarStore()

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

const catalogOptionsFor = (capability: ModelCapability, currentValue: string) => {
  const options = settingsStore.catalog
    .filter((m) => m.capability === capability && m.enabled)
    .map((m) => ({
      modelId: m.modelId,
      label: m.name && m.name !== m.modelId ? m.name : m.modelId,
      subtitle: m.name && m.name !== m.modelId ? m.modelId : '',
      isCurrentFallback: false,
    }))

  const trimmed = currentValue.trim()
  if (trimmed && !options.some((o) => o.modelId === trimmed)) {
    const existing = settingsStore.catalog.find((m) => m.modelId === trimmed)
    options.unshift({
      modelId: trimmed,
      label: existing?.name && existing.name !== trimmed ? existing.name : trimmed,
      subtitle: existing ? (existing.enabled ? 'Different capability' : 'Disabled in catalog') : 'Current',
      isCurrentFallback: true,
    })
  }

  return options
}

const textModelOptions = computed(() => catalogOptionsFor('text', textModelId.value))
const imageModelOptions = computed(() => catalogOptionsFor('image', imageModelId.value))
const speechModelOptions = computed(() => catalogOptionsFor('speech', speechModelId.value))
const videoModelOptions = computed(() => catalogOptionsFor('video', videoModelId.value))

type ModelField = 'text' | 'image' | 'speech' | 'video'

const setDefaultModel = (field: ModelField, value: AcceptableValue) => {
  if (typeof value !== 'string') return
  if (field === 'text') textModelId.value = value
  else if (field === 'image') imageModelId.value = value
  else if (field === 'speech') speechModelId.value = value
  else videoModelId.value = value
}

const setCatalogCapability = (value: AcceptableValue) => {
  if (typeof value === 'string' && MODEL_CAPABILITIES.includes(value as ModelCapability)) {
    catalogCapability.value = value as ModelCapability
  }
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
  <Alert v-if="settingsStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ settingsStore.error }}</AlertDescription>
  </Alert>

  <div
    v-if="settingsStore.loading && !settingsStore.userSettings && settingsStore.catalog.length === 0"
    class="mb-4 space-y-4"
  >
    <Skeleton class="h-64 w-full rounded-xl" />
    <Skeleton class="h-64 w-full rounded-xl" />
  </div>

  <template v-else>
    <Card class="mb-4 flex flex-col justify-between p-4">
      <div>
        <div class="mb-4">
          <div class="text-lg font-semibold">Active Default Models</div>
          <div class="text-xs text-muted-foreground">
            Used across all channels unless overridden per step
          </div>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Text Model" html-for="default-text-model">
            <Select
              :model-value="textModelId"
              :disabled="textModelOptions.length === 0"
              @update:model-value="(v) => setDefaultModel('text', v)"
            >
              <SelectTrigger id="default-text-model">
                <SelectValue placeholder="No enabled text models" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="opt in textModelOptions" :key="opt.modelId" :value="opt.modelId">
                  <div class="flex flex-col">
                    <span>{{ opt.label }}</span>
                    <span v-if="opt.subtitle" class="font-mono text-xs text-muted-foreground">
                      {{ opt.subtitle }}
                    </span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField label="Image Model" html-for="default-image-model">
            <Select
              :model-value="imageModelId"
              :disabled="imageModelOptions.length === 0"
              @update:model-value="(v) => setDefaultModel('image', v)"
            >
              <SelectTrigger id="default-image-model">
                <SelectValue placeholder="No enabled image models" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="opt in imageModelOptions" :key="opt.modelId" :value="opt.modelId">
                  <div class="flex flex-col">
                    <span>{{ opt.label }}</span>
                    <span v-if="opt.subtitle" class="font-mono text-xs text-muted-foreground">
                      {{ opt.subtitle }}
                    </span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField label="Speech Model" html-for="default-speech-model">
            <Select
              :model-value="speechModelId"
              :disabled="speechModelOptions.length === 0"
              @update:model-value="(v) => setDefaultModel('speech', v)"
            >
              <SelectTrigger id="default-speech-model">
                <SelectValue placeholder="No enabled speech models" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="opt in speechModelOptions" :key="opt.modelId" :value="opt.modelId">
                  <div class="flex flex-col">
                    <span>{{ opt.label }}</span>
                    <span v-if="opt.subtitle" class="font-mono text-xs text-muted-foreground">
                      {{ opt.subtitle }}
                    </span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          <FormField label="Speech Voice" html-for="default-speech-voice">
            <Input id="default-speech-voice" v-model="speechVoice" />
          </FormField>

          <FormField label="Video Clip Model" html-for="default-video-model" class="sm:col-span-2">
            <Select
              :model-value="videoModelId"
              :disabled="videoModelOptions.length === 0"
              @update:model-value="(v) => setDefaultModel('video', v)"
            >
              <SelectTrigger id="default-video-model">
                <SelectValue placeholder="No enabled video models" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="opt in videoModelOptions" :key="opt.modelId" :value="opt.modelId">
                  <div class="flex flex-col">
                    <span>{{ opt.label }}</span>
                    <span v-if="opt.subtitle" class="font-mono text-xs text-muted-foreground">
                      {{ opt.subtitle }}
                    </span>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </FormField>
        </div>
      </div>

      <div class="mt-4 flex justify-end border-t pt-4">
        <Button type="button" :disabled="busy" @click="handleSaveModels">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Save Defaults
        </Button>
      </div>
    </Card>

    <Card class="p-4">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-lg font-semibold">Model Catalog</div>
          <div class="text-xs text-muted-foreground">Available models tagged by capability</div>
        </div>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter by capability">
          <Button
            type="button"
            size="sm"
            :variant="capabilityFilter === 'all' ? 'default' : 'outline'"
            @click="capabilityFilter = 'all'"
          >
            All
          </Button>
          <Button
            v-for="cap in MODEL_CAPABILITIES"
            :key="cap"
            type="button"
            size="sm"
            class="capitalize"
            :variant="capabilityFilter === cap ? 'default' : 'outline'"
            @click="capabilityFilter = cap"
          >
            {{ cap }}
          </Button>
        </div>
      </div>

      <div class="mb-6 rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Model ID</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Capability</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-if="filteredCatalog.length === 0">
              <TableCell colspan="4" class="py-6 text-center text-muted-foreground">
                No models in catalog
              </TableCell>
            </TableRow>
            <TableRow v-for="item in filteredCatalog" :key="item.modelId">
              <TableCell class="font-mono text-xs">{{ item.modelId }}</TableCell>
              <TableCell>{{ item.name ?? '—' }}</TableCell>
              <TableCell>
                <Badge variant="default" class="capitalize">{{ item.capability }}</Badge>
              </TableCell>
              <TableCell>
                <Badge :variant="item.enabled ? 'success' : 'muted'">
                  {{ item.enabled ? 'Enabled' : 'Disabled' }}
                </Badge>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <Separator class="mb-4" />
      <div class="mb-3 text-sm font-semibold">Add or Update Catalog Entry</div>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <FormField label="Model ID" html-for="catalog-model-id" class="sm:col-span-4">
          <Input id="catalog-model-id" v-model="catalogModelId" placeholder="openai/gpt-4.1" />
        </FormField>
        <FormField label="Display Name (optional)" html-for="catalog-name" class="sm:col-span-3">
          <Input id="catalog-name" v-model="catalogName" />
        </FormField>
        <FormField label="Capability" html-for="catalog-capability" class="sm:col-span-3">
          <Select :model-value="catalogCapability" @update:model-value="setCatalogCapability">
            <SelectTrigger id="catalog-capability" class="capitalize">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="cap in MODEL_CAPABILITIES"
                :key="cap"
                :value="cap"
                class="capitalize"
              >
                {{ cap }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <div class="flex items-end pb-1.5 sm:col-span-2">
          <div class="flex items-center gap-2">
            <Switch id="catalog-enabled" v-model="catalogEnabled" />
            <Label for="catalog-enabled">Enabled</Label>
          </div>
        </div>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          type="button"
          :disabled="busy || !catalogModelId.trim()"
          @click="handleAddCatalog"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Save Catalog Entry
        </Button>
      </div>
    </Card>
  </template>
</template>
