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
import { Progress } from '@ui/progress'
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
  <Progress v-if="settingsStore.loading" class="mb-4" />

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
          <FormField label="Text Model ID" html-for="default-text-model">
            <Input id="default-text-model" v-model="textModelId" />
          </FormField>
          <FormField label="Image Model ID" html-for="default-image-model">
            <Input id="default-image-model" v-model="imageModelId" />
          </FormField>
          <FormField label="Speech Model ID" html-for="default-speech-model">
            <Input id="default-speech-model" v-model="speechModelId" />
          </FormField>
          <FormField label="Speech Voice" html-for="default-speech-voice">
            <Input id="default-speech-voice" v-model="speechVoice" />
          </FormField>
          <FormField label="Video Clip Model ID" html-for="default-video-model" class="sm:col-span-2">
            <Input id="default-video-model" v-model="videoModelId" />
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
