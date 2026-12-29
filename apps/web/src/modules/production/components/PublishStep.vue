<script setup lang="ts">
import { ref } from 'vue'
import { Copy, Download, HardDrive, Loader2, Youtube } from 'lucide-vue-next'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Separator } from '@ui/separator'
import { ProductionStore } from '@production/composables/production.store'
import type { IVideo } from '@production/types/IProduction.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  video: IVideo
}>()

const emit = defineEmits<{
  published: []
}>()

const productionStore = ProductionStore()
const snackbar = SnackbarStore()

const youtubeVideoId = ref('')
const busy = ref(false)

const copyText = async (label: string, text?: string) => {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    snackbar.success(`${label} copied to clipboard`)
  } catch {
    snackbar.error(`Failed to copy ${label.toLowerCase()}`)
  }
}

const handleMarkPublished = async () => {
  const id = youtubeVideoId.value.trim()
  if (id.length !== 11 || busy.value) return
  busy.value = true
  const ok = await productionStore.markPublished(props.video.id, id, props.video.timestamp)
  busy.value = false
  if (ok) {
    snackbar.success('Video marked as published')
    youtubeVideoId.value = ''
    emit('published')
  } else if (productionStore.error) {
    snackbar.error(productionStore.error)
  }
}
</script>

<template>
  <Card class="p-5">
    <h2 class="mb-3 text-base font-bold">Publish to YouTube</h2>

    <div class="mb-4 flex flex-wrap items-center gap-2">
      <Button
        v-if="video.package?.videoUrl"
        as="a"
        :href="video.package.videoUrl"
        target="_blank"
        rel="noopener noreferrer"
        download
        variant="secondary"
      >
        <Download class="size-4" />
        Download video
      </Button>
      <Button
        v-if="video.drive?.webViewLink"
        as="a"
        :href="video.drive.webViewLink"
        target="_blank"
        rel="noopener noreferrer"
        variant="outline"
      >
        <HardDrive class="size-4" />
        Open in Drive
      </Button>
    </div>

    <div v-if="video.package" class="mb-5 flex flex-col gap-3">
      <div v-if="video.package.title" class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="text-xs text-muted-foreground">Title</div>
          <div class="text-sm font-medium">{{ video.package.title }}</div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          @click="copyText('Title', video.package?.title)"
        >
          <Copy class="size-4" />
          Copy title
        </Button>
      </div>

      <div v-if="video.package.description" class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="text-xs text-muted-foreground">Description</div>
          <div class="whitespace-pre-line text-sm">{{ video.package.description }}</div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          @click="copyText('Description', video.package?.description)"
        >
          <Copy class="size-4" />
          Copy description
        </Button>
      </div>

      <div v-if="video.package.tags?.length" class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="text-xs text-muted-foreground">Tags</div>
          <div class="mt-1 flex flex-wrap gap-1">
            <Badge v-for="tag in video.package.tags" :key="tag" variant="outline">
              {{ tag }}
            </Badge>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          @click="copyText('Tags', video.package?.tags?.join(', '))"
        >
          <Copy class="size-4" />
          Copy tags
        </Button>
      </div>
    </div>

    <Separator class="mb-4" />

    <div class="flex flex-col items-stretch gap-2 sm:flex-row sm:items-end">
      <FormField
        label="YouTube video ID (11 characters)"
        html-for="publish-youtube-id"
        class="flex-1"
      >
        <Input
          id="publish-youtube-id"
          v-model="youtubeVideoId"
          maxlength="11"
          placeholder="e.g. dQw4w9WgXcQ"
          @keyup.enter="handleMarkPublished"
        />
      </FormField>
      <Button
        type="button"
        class="h-10"
        :disabled="busy || youtubeVideoId.trim().length !== 11"
        @click="handleMarkPublished"
      >
        <Loader2 v-if="busy" class="size-4 animate-spin" />
        <Youtube v-else class="size-4" />
        Mark published
      </Button>
    </div>
  </Card>
</template>
