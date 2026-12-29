<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ExternalLink, HardDrive, Image as ImageIcon, Play } from 'lucide-vue-next'
import { Button } from '@ui/button'
import type { IVideo } from '@production/types/IProduction.types'
import { formatDuration } from '@shared/utils/formatters.util'

const props = withDefaults(
  defineProps<{
    video: IVideo
    hideActions?: boolean
  }>(),
  {
    hideActions: false,
  },
)

const isPlayingVideo = ref(false)

watch(() => props.video.id, () => {
  isPlayingVideo.value = false
})

const hasMediaStage = computed(
  () => Boolean(props.video.package?.thumbUrl || props.video.package?.videoUrl),
)
</script>

<template>
  <div v-if="hasMediaStage" class="video-media-root flex flex-col">
    <div class="video-media-frame rounded-lg border bg-background">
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
        <Button
          v-if="video.package.thumbUrl"
          type="button"
          size="sm"
          class="video-back-thumb-btn h-7 px-2.5 text-xs"
          @click="isPlayingVideo = false"
        >
          <ImageIcon class="size-3.5" />
          Thumbnail
        </Button>
      </template>

      <!-- Clickable Uncropped Thumbnail with Play Overlay -->
      <button
        v-else-if="video.package?.thumbUrl && video.package?.videoUrl"
        type="button"
        aria-label="Play video inline"
        class="video-thumb-trigger"
        @click="isPlayingVideo = true"
      >
        <img
          :src="video.package.thumbUrl"
          :alt="video.package.title || 'Video thumbnail'"
          class="h-full w-full object-contain"
        />
        <div class="video-thumb-scrim">
          <div class="video-play-circle">
            <Play class="ml-0.5 size-8 fill-white text-white" />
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
      <img
        v-else-if="video.package?.thumbUrl"
        :src="video.package.thumbUrl"
        :alt="video.package.title || 'Video thumbnail'"
        class="aspect-video w-full object-contain"
      />
    </div>

    <div
      v-if="!hideActions && (video.package?.videoUrl || video.drive?.webViewLink)"
      class="mt-3 flex flex-wrap items-center gap-2"
    >
      <Button
        v-if="video.package?.videoUrl"
        as="a"
        :href="video.package.videoUrl"
        target="_blank"
        rel="noopener noreferrer"
        variant="outline"
        class="h-[38px]"
      >
        <ExternalLink class="size-4" />
        Open Video URL
      </Button>
      <Button
        v-if="video.drive?.webViewLink"
        as="a"
        :href="video.drive.webViewLink"
        target="_blank"
        rel="noopener noreferrer"
        variant="outline"
        class="h-[38px]"
      >
        <HardDrive class="size-4" />
        Open in Drive
      </Button>
    </div>
  </div>
</template>

<style scoped>
.video-media-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background-color: #0b090d;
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
  background-color: rgba(14, 11, 16, 0.78);
  color: #fff;
  backdrop-filter: blur(6px);
}

.video-back-thumb-btn:hover {
  background-color: rgba(14, 11, 16, 0.92);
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
  background-color: var(--primary);
  border-color: var(--primary);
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
