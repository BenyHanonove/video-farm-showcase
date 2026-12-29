<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Textarea } from '@ui/textarea'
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

const BIBLE_STYLE_SENTINEL = '__bible_default__'

const name = ref('')
const nicheSeed = ref('')
const artStyleId = ref<string | null>(null)
const saving = ref(false)
const changingStatus = ref(false)
const confirmArchive = ref(false)

const styleIds = computed(() => artStylesStore.styles.map((s) => s.id))
const selectedStyleValue = computed(() => artStyleId.value ?? BIBLE_STYLE_SENTINEL)

const setStyleValue = (value: AcceptableValue) => {
  if (typeof value !== 'string') return
  artStyleId.value = value === BIBLE_STYLE_SENTINEL ? null : value
}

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
  <Card class="mb-4 p-4">
    <div class="mb-4 text-lg font-bold">Channel Settings</div>
    <div class="grid gap-4">
      <FormField label="Channel Name" html-for="channel-settings-name">
        <Input id="channel-settings-name" v-model="name" maxlength="100" />
      </FormField>
      <FormField label="Niche Seed" html-for="channel-settings-niche">
        <Textarea id="channel-settings-niche" v-model="nicheSeed" maxlength="500" rows="3" />
      </FormField>
      <FormField label="Default Art Style" html-for="channel-settings-art-style">
        <Select
          :model-value="selectedStyleValue"
          :disabled="artStylesStore.loading"
          @update:model-value="setStyleValue"
        >
          <SelectTrigger id="channel-settings-art-style">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem :value="BIBLE_STYLE_SENTINEL">Use the bible art style</SelectItem>
            <SelectItem v-for="style in artStylesStore.styles" :key="style.id" :value="style.id">
              {{ style.name }}
            </SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    </div>

    <Alert v-if="artStylesStore.error" variant="destructive" class="mt-3">
      <AlertDescription>{{ artStylesStore.error }}</AlertDescription>
    </Alert>

    <div class="mt-4 flex justify-end">
      <Button type="button" :disabled="saving || !patch" @click="handleSave">
        <Loader2 v-if="saving" class="size-4 animate-spin" />
        Save
      </Button>
    </div>
  </Card>

  <Card class="p-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <div class="mb-1 text-lg font-bold">Status</div>
        <StatusChip :status="channel.status" />
        <div class="mt-2 text-sm text-muted-foreground">
          Paused and archived channels start no new pitches or builds. Nothing is deleted.
        </div>
      </div>
      <div class="flex gap-2">
        <Button
          v-if="channel.status === 'archived'"
          type="button"
          :disabled="changingStatus"
          @click="handleStatus('unarchive')"
        >
          <Loader2 v-if="changingStatus" class="size-4 animate-spin" />
          Unarchive
        </Button>
        <template v-else>
          <Button
            type="button"
            variant="outline"
            :disabled="changingStatus"
            @click="handleStatus(channel.status === 'paused' ? 'resume' : 'pause')"
          >
            <Loader2 v-if="changingStatus" class="size-4 animate-spin" />
            {{ channel.status === 'paused' ? 'Resume' : 'Pause' }}
          </Button>
          <Button
            type="button"
            variant="outline"
            class="border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
            :disabled="changingStatus"
            @click="confirmArchive = true"
          >
            Archive
          </Button>
        </template>
      </div>
    </div>
  </Card>

  <Dialog v-model:open="confirmArchive">
    <DialogContent class="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>Archive channel?</DialogTitle>
        <DialogDescription>
          "{{ channel.name }}" leaves the channel list. You can bring it back from Archived.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="confirmArchive = false">Cancel</Button>
        <Button type="button" variant="destructive" @click="handleStatus('archive')">
          Archive
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
