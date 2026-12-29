<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { Badge } from '@ui/badge'
import BibleEditorCard from '@channels/components/BibleEditorCard.vue'
import ChannelModelsPanel from '@channels/components/ChannelModelsPanel.vue'
import ChannelSettingsPanel from '@channels/components/ChannelSettingsPanel.vue'
import type { IChannel } from '@channels/types/IChannel.types'
import { InsightsStore } from '@insights/composables/insights.store'
import YoutubeCard from '@insights/components/YoutubeCard.vue'

const props = defineProps<{
  channel: IChannel
}>()

const insightsStore = InsightsStore()

onMounted(() => {
  if (!insightsStore.youtubeLinksLoaded) {
    void insightsStore.fetchYoutubeLinks()
  }
})

const bibleDone = computed(() => props.channel.bibleStatus === 'approved')
const artStyleDone = computed(() => Boolean(props.channel.artStyleId))
const youtubeDone = computed(() => insightsStore.isChannelLinked(props.channel.id))
const detailsDone = computed(() => Boolean(props.channel.name.trim() && props.channel.nicheSeed.trim()))
</script>

<template>
  <div class="flex flex-col gap-6">
    <!-- 1. Bible -->
    <section data-testid="setup-section-bible">
      <div class="mb-3 flex items-center gap-2">
        <h3 class="text-base font-bold">Bible</h3>
        <Badge data-testid="setup-chip-bible" :variant="bibleDone ? 'success' : 'warning'">
          {{ bibleDone ? 'Done' : 'Missing' }}
        </Badge>
      </div>
      <BibleEditorCard :channel="channel" />
    </section>

    <!-- 2. Art style -->
    <section data-testid="setup-section-art-style">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <h3 class="text-base font-bold">Art style</h3>
          <Badge data-testid="setup-chip-art-style" :variant="artStyleDone ? 'success' : 'warning'">
            {{ artStyleDone ? 'Done' : 'Missing' }}
          </Badge>
        </div>
        <RouterLink
          :to="{ name: 'settings', query: { tab: 'art-styles' } }"
          class="text-sm font-medium text-primary no-underline hover:underline"
        >
          Manage art styles
        </RouterLink>
      </div>
      <ChannelSettingsPanel :channel="channel" />
    </section>

    <!-- 3. Models -->
    <section data-testid="setup-section-models">
      <div class="mb-3 flex items-center gap-2">
        <h3 class="text-base font-bold">Models</h3>
        <Badge data-testid="setup-chip-models" variant="muted">Optional</Badge>
      </div>
      <ChannelModelsPanel :channel-id="channel.id" />
    </section>

    <!-- 4. YouTube -->
    <section data-testid="setup-section-youtube">
      <div class="mb-3 flex items-center gap-2">
        <h3 class="text-base font-bold">YouTube</h3>
        <Badge data-testid="setup-chip-youtube" :variant="youtubeDone ? 'success' : 'warning'">
          {{ youtubeDone ? 'Done' : 'Missing' }}
        </Badge>
      </div>
      <YoutubeCard :channel="channel" />
    </section>

    <!-- 5. Name, niche and archive -->
    <section data-testid="setup-section-details">
      <div class="mb-2 flex items-center gap-2">
        <h3 class="text-base font-bold">Name, niche and archive</h3>
        <Badge data-testid="setup-chip-details" :variant="detailsDone ? 'success' : 'warning'">
          {{ detailsDone ? 'Done' : 'Missing' }}
        </Badge>
      </div>
      <p class="text-sm text-muted-foreground">
        Edit the channel name, niche seed, pause or archive status in the Channel Settings and Status panels above.
      </p>
    </section>
  </div>
</template>
