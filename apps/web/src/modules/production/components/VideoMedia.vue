<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { IVideo } from '@production/types/IProduction.types'
import { formatDuration } from '@shared/utils/formatters.util'

const props = defineProps<{
  video: IVideo
}>()

const isPlayingVideo = ref(false)

watch(() => props.video.id, () => {
  isPlayingVideo.value = false
})

const hasMediaStage = computed(
  () => Boolean(props.video.package?.thumbUrl || props.video.package?.videoUrl),
)
</script>

<template>
  <div v-if="hasMediaStage" class="video-media-root d-flex flex-column">
    <v-sheet color="background" rounded="lg" border class="video-media-frame flex-grow-1 mb-3">
      <!-- Inline HTML5 Video Player -->
      <template
        v-if="video.package?.videoUrl && (isPlayingVideo || !video.package?.thumbUrl)"
      >
        <video
          :src="video.package.videoUrl"
          :poster="video.package.thumbUrl"
          controls
          :autoplay="isPlayingVideo"
          playsinline
          class="video-inline-player"
        />
        <v-btn
          v-if="video.package.thumbUrl"
          size="x-small"
          variant="flat"
          class="video-back-thumb-btn"
          prepend-icon="mdi-image-outline"
          @click="isPlayingVideo = false"
        >
          Thumbnail
        </v-btn>
      </template>

      <!-- Clickable Uncropped Thumbnail with Play Overlay -->
      <button
        v-else-if="video.package?.thumbUrl && video.package?.videoUrl"
        type="button"
        aria-label="Play video inline"
        class="video-thumb-trigger"
        @click="isPlayingVideo = true"
      >
        <v-img
          :src="video.package.thumbUrl"
          :aspect-ratio="16 / 9"
          class="w-100 h-100"
        />
        <div class="video-thumb-scrim">
          <div class="video-play-circle">
            <v-icon icon="mdi-play" size="34" color="white" class="ml-0.5" />
          </div>
        </div>
        <span class="video-thumb-pill video-thumb-pill--left">Click to play</span>
        <span
          v-if="video.durationSec"
          class="video-thumb-pill video-thumb-pill--right video-metric-val"
        >
          {{ formatDuration(video.durationSec) }}
        </span>
      </button>

      <!-- Static Uncropped Thumbnail when video URL is not available yet -->
      <v-img
        v-else-if="video.package?.thumbUrl"
        :src="video.package.thumbUrl"
        :aspect-ratio="16 / 9"
        class="w-100"
      />
    </v-sheet>

    <div
      v-if="video.package?.videoUrl || video.drive?.webViewLink"
      class="d-flex flex-wrap align-center ga-2"
    >
      <v-btn
        v-if="video.package?.videoUrl && video.package?.thumbUrl"
        variant="tonal"
        color="primary"
        height="38"
        :prepend-icon="isPlayingVideo ? 'mdi-image-outline' : 'mdi-play-circle-outline'"
        @click="isPlayingVideo = !isPlayingVideo"
      >
        {{ isPlayingVideo ? 'Show Thumbnail' : 'Play Video' }}
      </v-btn>
      <v-btn
        v-if="video.package?.videoUrl"
        :href="video.package.videoUrl"
        target="_blank"
        variant="outlined"
        height="38"
        prepend-icon="mdi-open-in-new"
      >
        Open Video URL
      </v-btn>
      <v-btn
        v-if="video.drive?.webViewLink"
        :href="video.drive.webViewLink"
        target="_blank"
        variant="outlined"
        height="38"
        prepend-icon="mdi-google-drive"
      >
        Open in Drive
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
.video-media-root {
  height: 100%;
}

.video-media-frame {
  position: relative;
  width: 100%;
  min-height: 240px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background-color: #0b090d !important;
}

.video-inline-player {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background-color: #000;
}

.video-back-thumb-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  background-color: rgba(14, 11, 16, 0.78) !important;
  color: #fff !important;
  backdrop-filter: blur(6px);
}

.video-thumb-trigger {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.video-thumb-scrim {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, rgba(0, 0, 0, 0.14) 0%, rgba(0, 0, 0, 0.42) 100%);
  transition: opacity 180ms ease;
}

.video-play-circle {
  width: 64px;
  height: 64px;
  border-radius: 9999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: rgba(14, 11, 16, 0.72);
  border: 2px solid rgba(255, 255, 255, 0.85);
  backdrop-filter: blur(6px);
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.45);
  transition:
    transform 180ms ease,
    background-color 180ms ease,
    border-color 180ms ease;
}

.video-thumb-trigger:hover .video-play-circle,
.video-thumb-trigger:focus-visible .video-play-circle {
  transform: scale(1.08);
  background-color: rgb(var(--v-theme-primary));
  border-color: rgb(var(--v-theme-primary));
}

.video-thumb-pill {
  position: absolute;
  bottom: 10px;
  padding: 3px 9px;
  border-radius: 6px;
  font-size: 0.75rem;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.95);
  background-color: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(4px);
}

.video-thumb-pill--left {
  left: 10px;
}

.video-thumb-pill--right {
  right: 10px;
}

.video-metric-val {
  font-variant-numeric: tabular-nums;
}
</style>
