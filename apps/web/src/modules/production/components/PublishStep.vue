<script setup lang="ts">
import { ref } from 'vue'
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
  if (id.length !== 11) return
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
  <v-card class="pa-5" border>
    <h2 class="text-subtitle-1 font-weight-bold mb-3">Publish to YouTube</h2>

    <div class="d-flex flex-wrap align-center ga-2 mb-4">
      <v-btn
        v-if="video.package?.videoUrl"
        :href="video.package.videoUrl"
        target="_blank"
        download
        color="primary"
        variant="tonal"
        prepend-icon="mdi-download"
      >
        Download video
      </v-btn>
      <v-btn
        v-if="video.drive?.webViewLink"
        :href="video.drive.webViewLink"
        target="_blank"
        variant="outlined"
        prepend-icon="mdi-google-drive"
      >
        Open in Drive
      </v-btn>
    </div>

    <div v-if="video.package" class="d-flex flex-column ga-3 mb-5">
      <div v-if="video.package.title" class="d-flex align-start justify-space-between ga-3">
        <div class="min-w-0">
          <div class="text-caption text-medium-emphasis">Title</div>
          <div class="text-body-2 font-weight-medium">{{ video.package.title }}</div>
        </div>
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-content-copy"
          @click="copyText('Title', video.package?.title)"
        >
          Copy title
        </v-btn>
      </div>

      <div v-if="video.package.description" class="d-flex align-start justify-space-between ga-3">
        <div class="min-w-0">
          <div class="text-caption text-medium-emphasis">Description</div>
          <div class="text-body-2" style="white-space: pre-line">{{ video.package.description }}</div>
        </div>
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-content-copy"
          @click="copyText('Description', video.package?.description)"
        >
          Copy description
        </v-btn>
      </div>

      <div v-if="video.package.tags?.length" class="d-flex align-start justify-space-between ga-3">
        <div class="min-w-0">
          <div class="text-caption text-medium-emphasis">Tags</div>
          <div class="d-flex flex-wrap ga-1 mt-1">
            <v-chip v-for="tag in video.package.tags" :key="tag" size="small" variant="outlined">
              {{ tag }}
            </v-chip>
          </div>
        </div>
        <v-btn
          variant="text"
          size="small"
          prepend-icon="mdi-content-copy"
          @click="copyText('Tags', video.package?.tags?.join(', '))"
        >
          Copy tags
        </v-btn>
      </div>
    </div>

    <v-divider class="mb-4" />

    <div class="d-flex flex-column flex-sm-row align-stretch align-sm-center ga-2">
      <v-text-field
        v-model="youtubeVideoId"
        maxlength="11"
        label="YouTube video ID (11 characters)"
        placeholder="e.g. dQw4w9WgXcQ"
        hide-details="auto"
        class="flex-grow-1"
        @keyup.enter="handleMarkPublished"
      />
      <v-btn
        color="primary"
        variant="flat"
        height="40"
        prepend-icon="mdi-youtube"
        :loading="busy"
        :disabled="youtubeVideoId.trim().length !== 11"
        @click="handleMarkPublished"
      >
        Mark published
      </v-btn>
    </div>
  </v-card>
</template>
