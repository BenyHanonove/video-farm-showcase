<script setup lang="ts">
import { ref, watch } from 'vue'
import { CheckCircle2, Code, Eye, Loader2, RefreshCw, Send, Wand2 } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'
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
  <Card class="p-4">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <span class="text-lg font-bold">Channel Bible</span>
        <StatusChip :status="channel.bibleStatus" />
      </div>
      <div class="flex flex-wrap gap-2">
        <Button
          v-if="channel.bible && channel.bibleStatus === 'ready'"
          type="button"
          class="bg-success text-success-foreground hover:bg-success/90"
          :disabled="busy"
          @click="handleApprove"
        >
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          <CheckCircle2 v-else class="size-4" />
          Approve Bible
        </Button>
        <Button
          v-if="channel.bible"
          type="button"
          variant="outline"
          @click="editingJson = !editingJson"
        >
          <Eye v-if="editingJson" class="size-4" />
          <Code v-else class="size-4" />
          {{ editingJson ? 'View Formatted' : 'Edit JSON' }}
        </Button>
      </div>
    </div>

    <Alert v-if="channel.bibleError" variant="destructive" class="mb-4">
      <AlertDescription>{{ channel.bibleError }}</AlertDescription>
    </Alert>

    <Alert v-if="channel.bibleStatus === 'generating'" variant="info" class="mb-4">
      <AlertDescription>
        Bible generation is currently running asynchronously. Refresh or wait for auto-polling to update.
      </AlertDescription>
    </Alert>

    <div v-if="!channel.bible" class="mb-4">
      <FormField label="Optional Generation Hint" html-for="bible-generate-hint" class="mb-3">
        <Textarea
          id="bible-generate-hint"
          v-model="generateHint"
          placeholder="Any extra stylistic or thematic direction for the AI..."
          rows="2"
        />
      </FormField>
      <Button type="button" :disabled="busy" @click="handleGenerate">
        <Loader2 v-if="busy" class="size-4 animate-spin" />
        <Wand2 v-else class="size-4" />
        Generate Bible
      </Button>
    </div>

    <div v-else-if="editingJson">
      <FormField label="Bible JSON" html-for="bible-json" class="mb-3">
        <Textarea id="bible-json" v-model="bibleJson" rows="18" class="font-mono text-xs" />
      </FormField>
      <div class="flex justify-end gap-2">
        <Button type="button" variant="ghost" @click="editingJson = false">Cancel</Button>
        <Button type="button" :disabled="busy" @click="handleSaveJson">
          <Loader2 v-if="busy" class="size-4 animate-spin" />
          Save Bible
        </Button>
      </div>
    </div>

    <div v-else>
      <div class="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Card class="h-full p-3 shadow-none">
          <div class="text-xs text-muted-foreground">Niche &amp; Angle</div>
          <div class="mt-1 text-base font-medium">{{ channel.bible.niche }}</div>
          <div class="mt-1 text-sm text-muted-foreground">{{ channel.bible.angle }}</div>
        </Card>
        <Card class="h-full p-3 shadow-none">
          <div class="text-xs text-muted-foreground">Audience &amp; Tone</div>
          <div class="mt-1 text-base font-medium">{{ channel.bible.audience }}</div>
          <div class="mt-1 text-sm text-muted-foreground">{{ channel.bible.tone }}</div>
        </Card>
        <Card class="h-full p-3 shadow-none">
          <div class="text-xs text-muted-foreground">
            Art Style ({{ channel.bible.artStyle.aspectRatio }})
          </div>
          <div class="mt-1 text-base font-medium">{{ channel.bible.artStyle.name }}</div>
          <div class="mt-1 text-sm text-muted-foreground">{{ channel.bible.artStyle.description }}</div>
          <div class="mt-2 flex flex-wrap gap-1">
            <Badge
              v-for="hex in channel.bible.artStyle.palette"
              :key="hex"
              variant="outline"
              class="gap-1.5 font-mono text-[11px]"
            >
              <span
                class="size-2.5 rounded-full border border-border"
                :style="{ backgroundColor: hex }"
              />
              {{ hex }}
            </Badge>
          </div>
        </Card>
        <Card class="h-full p-3 shadow-none">
          <div class="text-xs text-muted-foreground">Narrator &amp; Length</div>
          <div class="mt-1 text-base font-medium">
            Voice: {{ channel.bible.narrator.voiceId }} ({{ channel.bible.narrator.pace }})
          </div>
          <div class="mt-1 text-sm text-muted-foreground">{{ channel.bible.narrator.style }}</div>
          <div class="mt-2 text-xs text-muted-foreground">
            Length: {{ channel.bible.length.minMinutes }}–{{ channel.bible.length.maxMinutes }} min
          </div>
        </Card>
      </div>

      <div class="mt-4 rounded-lg border bg-surface-subtle p-4">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm font-bold">Request AI Revision</div>
          <span class="text-xs text-muted-foreground">
            Adjust tone, art style, hooks, or banned topics
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Input
            v-model="commentText"
            placeholder="Ask the AI to adjust tone, art style, hooks, or banned topics..."
            class="min-w-[220px] flex-1 bg-background"
          />
          <Button
            type="button"
            variant="secondary"
            class="h-10"
            :disabled="busy || !commentText.trim()"
            @click="handleComment"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <Send v-else class="size-4" />
            Send Revision
          </Button>
          <Button
            type="button"
            variant="outline"
            class="h-10"
            :disabled="busy"
            @click="handleGenerate"
          >
            <Loader2 v-if="busy" class="size-4 animate-spin" />
            <RefreshCw v-else class="size-4" />
            Regenerate
          </Button>
        </div>
      </div>
    </div>
  </Card>
</template>
