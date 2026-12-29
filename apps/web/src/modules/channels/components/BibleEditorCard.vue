<script setup lang="ts">
import { ref, watch } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import type { IChannel, IChannelBible } from '@channels/types/IChannel.types'

const props = defineProps<{
  channel: IChannel
}>()

const channelsStore = ChannelsStore()
const snackbar = SnackbarStore()

const generateHint = ref('')
const commentText = ref('')
const bibleJson = ref('')
const editingJson = ref(false)
const busy = ref(false)

watch(
  () => props.channel.bible,
  (bible) => {
    bibleJson.value = bible ? JSON.stringify(bible, null, 2) : ''
  },
  { immediate: true },
)

const handleGenerate = async () => {
  busy.value = true
  const ok = await channelsStore.generateBible(props.channel.id, generateHint.value)
  busy.value = false
  if (ok) {
    generateHint.value = ''
    snackbar.success('Bible generation started')
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}

const handleComment = async () => {
  if (!commentText.value.trim()) return
  busy.value = true
  const ok = await channelsStore.commentBible(
    props.channel.id,
    commentText.value.trim(),
    props.channel.timestamp,
  )
  busy.value = false
  if (ok) {
    commentText.value = ''
    snackbar.success('Bible revision requested')
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}

const handleApprove = async () => {
  busy.value = true
  const ok = await channelsStore.approveBible(props.channel.id, props.channel.timestamp)
  busy.value = false
  if (ok) {
    snackbar.success('Channel bible approved')
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}

const handleSaveJson = async () => {
  try {
    const parsed = JSON.parse(bibleJson.value) as IChannelBible
    busy.value = true
    const ok = await channelsStore.updateBible(props.channel.id, parsed, props.channel.timestamp)
    busy.value = false
    if (ok) {
      editingJson.value = false
      snackbar.success('Channel bible updated')
    } else if (channelsStore.error) {
      snackbar.error(channelsStore.error)
    }
  } catch {
    snackbar.error('Invalid JSON format for channel bible')
  }
}
</script>

<template>
  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
      <div class="d-flex align-center ga-3">
        <span class="text-h6 font-weight-bold">Channel Bible</span>
        <StatusChip :status="channel.bibleStatus" />
      </div>
      <div class="d-flex flex-wrap ga-2">
        <v-btn
          v-if="channel.bible && channel.bibleStatus === 'ready'"
          color="success"
          prepend-icon="mdi-check-circle-outline"
          :loading="busy"
          @click="handleApprove"
        >
          Approve Bible
        </v-btn>
        <v-btn
          v-if="channel.bible"
          variant="outlined"
          :prepend-icon="editingJson ? 'mdi-eye-outline' : 'mdi-code-json'"
          @click="editingJson = !editingJson"
        >
          {{ editingJson ? 'View Formatted' : 'Edit JSON' }}
        </v-btn>
      </div>
    </div>

    <v-alert v-if="channel.bibleError" type="error" variant="tonal" class="mb-4">
      {{ channel.bibleError }}
    </v-alert>

    <v-alert v-if="channel.bibleStatus === 'generating'" type="info" variant="tonal" class="mb-4">
      Bible generation is currently running asynchronously. Refresh or wait for auto-polling to update.
    </v-alert>

    <div v-if="!channel.bible" class="mb-4">
      <v-textarea
        v-model="generateHint"
        label="Optional Generation Hint"
        placeholder="Any extra stylistic or thematic direction for the AI..."
        rows="2"
        class="mb-3"
      />
      <v-btn
        color="primary"
        prepend-icon="mdi-auto-fix"
        :loading="busy"
        @click="handleGenerate"
      >
        Generate Bible
      </v-btn>
    </div>

    <div v-else-if="editingJson">
      <v-textarea v-model="bibleJson" label="Bible JSON" rows="18" class="mb-3" />
      <div class="d-flex justify-end ga-2">
        <v-btn variant="text" @click="editingJson = false">Cancel</v-btn>
        <v-btn color="primary" :loading="busy" @click="handleSaveJson">Save Bible</v-btn>
      </div>
    </div>

    <div v-else>
      <v-row dense class="mb-4">
        <v-col cols="12" md="6">
          <v-card variant="outlined" class="pa-3" height="100%">
            <div class="text-caption text-medium-emphasis">Niche &amp; Angle</div>
            <div class="text-body-1 font-weight-medium mt-1">{{ channel.bible.niche }}</div>
            <div class="text-body-2 text-medium-emphasis mt-1">{{ channel.bible.angle }}</div>
          </v-card>
        </v-col>
        <v-col cols="12" md="6">
          <v-card variant="outlined" class="pa-3" height="100%">
            <div class="text-caption text-medium-emphasis">Audience &amp; Tone</div>
            <div class="text-body-1 font-weight-medium mt-1">{{ channel.bible.audience }}</div>
            <div class="text-body-2 text-medium-emphasis mt-1">{{ channel.bible.tone }}</div>
          </v-card>
        </v-col>
        <v-col cols="12" md="6">
          <v-card variant="outlined" class="pa-3" height="100%">
            <div class="text-caption text-medium-emphasis">Art Style ({{ channel.bible.artStyle.aspectRatio }})</div>
            <div class="text-body-1 font-weight-medium mt-1">{{ channel.bible.artStyle.name }}</div>
            <div class="text-body-2 text-medium-emphasis mt-1">{{ channel.bible.artStyle.description }}</div>
            <div class="d-flex flex-wrap ga-1 mt-2">
              <v-chip
                v-for="hex in channel.bible.artStyle.palette"
                :key="hex"
                size="x-small"
                :color="hex"
                variant="flat"
              >
                {{ hex }}
              </v-chip>
            </div>
          </v-card>
        </v-col>
        <v-col cols="12" md="6">
          <v-card variant="outlined" class="pa-3" height="100%">
            <div class="text-caption text-medium-emphasis">Narrator &amp; Length</div>
            <div class="text-body-1 font-weight-medium mt-1">
              Voice: {{ channel.bible.narrator.voiceId }} ({{ channel.bible.narrator.pace }})
            </div>
            <div class="text-body-2 text-medium-emphasis mt-1">{{ channel.bible.narrator.style }}</div>
            <div class="text-caption mt-2">
              Length: {{ channel.bible.length.minMinutes }}–{{ channel.bible.length.maxMinutes }} min
            </div>
          </v-card>
        </v-col>
      </v-row>

      <v-sheet color="surface-subtle" rounded="lg" border class="pa-4 mt-4">
        <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-3">
          <div class="text-subtitle-2 font-weight-bold">Request AI Revision</div>
          <span class="text-caption text-medium-emphasis">Adjust tone, art style, hooks, or banned topics</span>
        </div>
        <div class="d-flex flex-wrap align-center ga-2">
          <v-text-field
            v-model="commentText"
            placeholder="Ask the AI to adjust tone, art style, hooks, or banned topics..."
            bg-color="background"
            class="flex-grow-1"
          />
          <v-btn
            color="secondary"
            variant="tonal"
            height="40"
            prepend-icon="mdi-send"
            :loading="busy"
            :disabled="!commentText.trim()"
            @click="handleComment"
          >
            Send Revision
          </v-btn>
          <v-btn
            variant="outlined"
            height="40"
            prepend-icon="mdi-refresh"
            :loading="busy"
            @click="handleGenerate"
          >
            Regenerate
          </v-btn>
        </div>
      </v-sheet>
    </div>
  </v-card>
</template>
