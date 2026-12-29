<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@ui/dialog'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Textarea } from '@ui/textarea'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import { ChannelsStore } from '@channels/composables/channels.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const model = defineModel<boolean>({ required: true })
const emit = defineEmits<{ created: [id: string] }>()

const channelsStore = ChannelsStore()
const artStylesStore = ArtStylesStore()
const snackbar = SnackbarStore()

const name = ref('')
const nicheSeed = ref('')
const language = ref('en')
const artStyleId = ref('')
const voiceId = ref('')
const submitting = ref(false)

const hasArtStyles = computed(() => artStylesStore.styles.length > 0)
const noArtStylesMessage = computed(() => !artStylesStore.loading && artStylesStore.styles.length === 0)
const canSubmit = computed(
  () => !submitting.value && Boolean(name.value.trim()) && Boolean(nicheSeed.value.trim()) && Boolean(artStyleId.value),
)

const setArtStyle = (value: AcceptableValue) => {
  if (typeof value === 'string') {
    artStyleId.value = value
  }
}

const ensureStyles = async () => {
  if (artStylesStore.styles.length === 0 && !artStylesStore.loading) {
    await artStylesStore.fetchStyles()
  }
  if (!artStyleId.value && artStylesStore.styles[0]) {
    artStyleId.value = artStylesStore.styles[0].id
  }
}

onMounted(() => {
  void ensureStyles()
})

watch(model, (open) => {
  if (open) {
    void ensureStyles()
  }
})

const handleSubmit = async () => {
  if (!name.value.trim() || !nicheSeed.value.trim() || !artStyleId.value) return
  submitting.value = true
  const trimmedVoice = voiceId.value.trim()
  const created = await channelsStore.createChannel({
    name: name.value.trim(),
    nicheSeed: nicheSeed.value.trim(),
    language: language.value.trim() || 'en',
    artStyleId: artStyleId.value,
    ...(trimmedVoice ? { voiceId: trimmedVoice } : {}),
  })
  submitting.value = false

  if (created) {
    snackbar.success(`Channel "${created.name}" created`)
    name.value = ''
    nicheSeed.value = ''
    language.value = 'en'
    voiceId.value = ''
    artStyleId.value = artStylesStore.styles[0]?.id ?? ''
    model.value = false
    emit('created', created.id)
  } else if (channelsStore.error) {
    snackbar.error(channelsStore.error)
  }
}
</script>

<template>
  <Dialog v-model:open="model">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-[520px]">
      <DialogHeader>
        <DialogTitle>Create Channel</DialogTitle>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="handleSubmit">
        <Alert v-if="noArtStylesMessage" variant="warning">
          <AlertDescription>
            No art styles found. Please create an art style first in
            <RouterLink
              :to="{ name: 'settings', query: { tab: 'art-styles' } }"
              class="font-medium underline"
              @click="model = false"
            >
              Settings &rarr; Art Styles
            </RouterLink>
            before creating a channel.
          </AlertDescription>
        </Alert>

        <FormField label="Channel Name" html-for="create-channel-name" required>
          <Input
            id="create-channel-name"
            v-model="name"
            placeholder="e.g. Deep History Mysteries"
            required
          />
        </FormField>
        <FormField label="Niche Seed" html-for="create-channel-niche" required>
          <Textarea
            id="create-channel-niche"
            v-model="nicheSeed"
            placeholder="Describe the channel concept, target audience, and storytelling angle"
            rows="3"
            required
          />
        </FormField>
        <FormField label="Art Style" html-for="create-channel-art-style" required>
          <Select
            :model-value="artStyleId"
            :disabled="artStylesStore.loading || !hasArtStyles"
            @update:model-value="setArtStyle"
          >
            <SelectTrigger id="create-channel-art-style">
              <SelectValue placeholder="Select an art style" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="style in artStylesStore.styles" :key="style.id" :value="style.id">
                {{ style.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Language (ISO code)" html-for="create-channel-language">
            <Input
              id="create-channel-language"
              v-model="language"
              placeholder="en or en-US"
            />
          </FormField>
          <FormField label="Voice ID (optional)" html-for="create-channel-voice-id">
            <Input
              id="create-channel-voice-id"
              v-model="voiceId"
              maxlength="64"
              placeholder="e.g. alloy"
            />
          </FormField>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" @click="model = false">Cancel</Button>
          <Button type="submit" :disabled="!canSubmit">
            <Loader2 v-if="submitting" class="size-4 animate-spin" />
            Create
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
