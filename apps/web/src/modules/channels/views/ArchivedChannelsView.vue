<script setup lang="ts">
import { onMounted } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import type { IChannel } from '@channels/types/IChannel.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const channelsStore = ChannelsStore()
const snackbar = SnackbarStore()

const handleUnarchive = async (channel: IChannel) => {
  const ok = await channelsStore.setChannelStatus(channel.id, 'unarchive', channel.timestamp)
  if (ok) {
    snackbar.success(`Channel "${channel.name}" unarchived`)
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
    await channelsStore.fetchArchivedChannels()
  }
}

onMounted(channelsStore.fetchArchivedChannels)
</script>

<template>
  <PageHeader title="Archived Channels" subtitle="Hidden from the channel list. Nothing is deleted." />

  <v-alert v-if="channelsStore.error" type="error" variant="tonal" class="mb-4">
    {{ channelsStore.error }}
  </v-alert>

  <EmptyState
    v-if="channelsStore.archivedChannels.length === 0"
    title="No archived channels"
    icon="mdi-archive-outline"
  />

  <v-card v-else>
    <v-list lines="two">
      <v-list-item
        v-for="channel in channelsStore.archivedChannels"
        :key="channel.id"
        :title="channel.name"
        :subtitle="channel.nicheSeed"
        :to="{ name: 'channel-detail', params: { id: channel.id } }"
      >
        <template #append>
          <v-btn variant="outlined" size="small" @click.prevent.stop="handleUnarchive(channel)">
            Unarchive
          </v-btn>
        </template>
      </v-list-item>
    </v-list>
  </v-card>
</template>
