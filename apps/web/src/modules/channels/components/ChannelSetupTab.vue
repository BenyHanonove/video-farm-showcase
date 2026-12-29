<script setup lang="ts">
import { computed } from 'vue'
import BibleEditorCard from '@channels/components/BibleEditorCard.vue'
import ChannelModelsPanel from '@channels/components/ChannelModelsPanel.vue'
import ChannelSettingsPanel from '@channels/components/ChannelSettingsPanel.vue'
import type { IChannel } from '@channels/types/IChannel.types'
import YoutubeCard from '@insights/components/YoutubeCard.vue'

const props = defineProps<{
  channel: IChannel
}>()

const bibleDone = computed(() => props.channel.bibleStatus === 'approved')
const artStyleDone = computed(() => Boolean(props.channel.defaultArtStyleId))
const youtubeDone = computed(() => props.channel.youtubeLinked)
const detailsDone = computed(() => Boolean(props.channel.name.trim() && props.channel.nicheSeed.trim()))
</script>

<template>
  <div class="d-flex flex-column ga-6">
    <!-- 1. Bible -->
    <section data-testid="setup-section-bible">
      <div class="d-flex align-center ga-2 mb-3">
        <h3 class="text-subtitle-1 font-weight-bold">Bible</h3>
        <v-chip
          data-testid="setup-chip-bible"
          size="small"
          variant="tonal"
          :color="bibleDone ? 'success' : 'warning'"
        >
          {{ bibleDone ? 'Done' : 'Missing' }}
        </v-chip>
      </div>
      <BibleEditorCard :channel="channel" />
    </section>

    <!-- 2. Art style -->
    <section data-testid="setup-section-art-style">
      <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-3">
        <div class="d-flex align-center ga-2">
          <h3 class="text-subtitle-1 font-weight-bold">Art style</h3>
          <v-chip
            data-testid="setup-chip-art-style"
            size="small"
            variant="tonal"
            :color="artStyleDone ? 'success' : 'warning'"
          >
            {{ artStyleDone ? 'Done' : 'Missing' }}
          </v-chip>
        </div>
        <router-link
          :to="{ name: 'settings', query: { tab: 'art-styles' } }"
          class="text-body-2 text-primary text-decoration-none font-weight-medium"
        >
          Manage art styles
        </router-link>
      </div>
      <ChannelSettingsPanel :channel="channel" />
    </section>

    <!-- 3. Models -->
    <section data-testid="setup-section-models">
      <div class="d-flex align-center ga-2 mb-3">
        <h3 class="text-subtitle-1 font-weight-bold">Models</h3>
        <v-chip
          data-testid="setup-chip-models"
          size="small"
          variant="tonal"
          color="default"
        >
          Optional
        </v-chip>
      </div>
      <ChannelModelsPanel :channel-id="channel.id" />
    </section>

    <!-- 4. YouTube -->
    <section data-testid="setup-section-youtube">
      <div class="d-flex align-center ga-2 mb-3">
        <h3 class="text-subtitle-1 font-weight-bold">YouTube</h3>
        <v-chip
          data-testid="setup-chip-youtube"
          size="small"
          variant="tonal"
          :color="youtubeDone ? 'success' : 'warning'"
        >
          {{ youtubeDone ? 'Done' : 'Missing' }}
        </v-chip>
      </div>
      <YoutubeCard :channel="channel" />
    </section>

    <!-- 5. Name, niche and archive -->
    <section data-testid="setup-section-details">
      <div class="d-flex align-center ga-2 mb-2">
        <h3 class="text-subtitle-1 font-weight-bold">Name, niche and archive</h3>
        <v-chip
          data-testid="setup-chip-details"
          size="small"
          variant="tonal"
          :color="detailsDone ? 'success' : 'warning'"
        >
          {{ detailsDone ? 'Done' : 'Missing' }}
        </v-chip>
      </div>
      <p class="text-body-2 text-medium-emphasis">
        Edit the channel name, niche seed, pause or archive status in the Channel Settings and Status panels above.
      </p>
    </section>
  </div>
</template>
