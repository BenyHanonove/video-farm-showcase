<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import { ChannelsStore } from '@channels/composables/channels.store'
import type { ChannelStatusAction, IChannel } from '@channels/types/IChannel.types'
import { buildChannelPatch } from '@channels/utils/channelPatch.util'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const props = defineProps<{
  channel: IChannel
}>()

const channelsStore = ChannelsStore()
const artStylesStore = ArtStylesStore()
const snackbar = SnackbarStore()

const name = ref('')
const nicheSeed = ref('')
const artStyleId = ref<string | null>(null)
const saving = ref(false)
const changingStatus = ref(false)
const confirmArchive = ref(false)

const styleIds = computed(() => artStylesStore.styles.map((s) => s.id))
const styleItems = computed(() => [
  { title: 'Use the bible art style', value: null },
  ...artStylesStore.styles.map((s) => ({ title: s.name, value: s.id })),
])

const patch = computed(() =>
  buildChannelPatch(
    props.channel,
    { name: name.value, nicheSeed: nicheSeed.value, artStyleId: artStyleId.value },
    styleIds.value,
  ),
)

// Reload the form when the server copy changes or the style list arrives
watch(
  [() => props.channel.id, () => props.channel.timestamp],
  () => {
    name.value = props.channel.name
    nicheSeed.value = props.channel.nicheSeed
  },
  { immediate: true },
)
watch(
  [() => props.channel.id, () => props.channel.timestamp, () => styleIds.value.join()],
  () => {
    const saved = props.channel.defaultArtStyleId ?? ''
    artStyleId.value = styleIds.value.includes(saved) ? saved : null
  },
  { immediate: true },
)

onMounted(artStylesStore.fetchStyles)

const handleSave = async () => {
  if (!patch.value) return
  saving.value = true
  const ok = await channelsStore.updateChannel(props.channel.id, patch.value)
  saving.value = false
  if (ok) snackbar.success('Channel saved')
  else if (channelsStore.error) snackbar.error(channelsStore.error)
}

const handleStatus = async (action: ChannelStatusAction) => {
  confirmArchive.value = false
  changingStatus.value = true
  const ok = await channelsStore.setChannelStatus(props.channel.id, action, props.channel.timestamp)
  changingStatus.value = false
  if (ok) snackbar.success(`Channel is now ${channelsStore.selectedChannel?.status}`)
  else if (channelsStore.error) snackbar.error(channelsStore.error)
}
</script>

<template>
  <v-card class="pa-4 mb-4">
    <div class="text-h6 font-weight-bold mb-4">Channel Settings</div>
    <v-text-field v-model="name" label="Channel Name" maxlength="100" class="mb-4" />
    <v-textarea v-model="nicheSeed" label="Niche Seed" maxlength="500" rows="3" class="mb-4" />
    <v-select
      v-model="artStyleId"
      :items="styleItems"
      :loading="artStylesStore.loading"
      label="Default Art Style"
    />
    <v-alert v-if="artStylesStore.error" type="error" variant="tonal" class="mt-3">
      {{ artStylesStore.error }}
    </v-alert>
    <div class="d-flex justify-end mt-3">
      <v-btn color="primary" :loading="saving" :disabled="!patch" @click="handleSave">Save</v-btn>
    </div>
  </v-card>

  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3">
      <div>
        <div class="text-h6 font-weight-bold mb-1">Status</div>
        <StatusChip :status="channel.status" />
        <div class="text-body-2 text-medium-emphasis mt-2">
          Paused and archived channels start no new pitches or builds. Nothing is deleted.
        </div>
      </div>
      <div class="d-flex ga-2">
        <v-btn
          v-if="channel.status === 'archived'"
          color="primary"
          :loading="changingStatus"
          @click="handleStatus('unarchive')"
        >
          Unarchive
        </v-btn>
        <template v-else>
          <v-btn
            variant="outlined"
            :loading="changingStatus"
            @click="handleStatus(channel.status === 'paused' ? 'resume' : 'pause')"
          >
            {{ channel.status === 'paused' ? 'Resume' : 'Pause' }}
          </v-btn>
          <v-btn color="error" variant="tonal" :disabled="changingStatus" @click="confirmArchive = true">
            Archive
          </v-btn>
        </template>
      </div>
    </div>
  </v-card>

  <v-dialog v-model="confirmArchive" max-width="440">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Archive channel?</v-card-title>
      <v-card-text>
        "{{ channel.name }}" leaves the channel list. You can bring it back from Archived.
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="confirmArchive = false">Cancel</v-btn>
        <v-btn color="error" @click="handleStatus('archive')">Archive</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
