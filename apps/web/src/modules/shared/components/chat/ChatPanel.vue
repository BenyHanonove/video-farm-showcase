<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ChatStore } from '@shared/composables/chat.store'
import type { ChatApi, ChatTarget, IChatChange, IChatMessage } from '@shared/types/IChat.types'

const props = defineProps<{
  api: ChatApi
  // The item the chat is about, such as /videos/:id
  path: string
  // What a video message is about; pitch messages send none
  target?: ChatTarget
  canApply: boolean
  // Why apply and undo are off for the moment
  applyBlocked?: string
  // Why no message can be sent now
  sendBlocked?: string
  onChanged: (change: IChatChange | null) => unknown
  drawing?: () => Promise<boolean | null>
}>()

const chat = ChatStore()
const draft = ref('')
let opened = 0

const FIELDS: Record<string, string> = {
  title: 'Title',
  summary: 'Summary',
  productionPrompt: 'Production prompt',
  targetMinutes: 'Length (minutes)',
  thumbnailNote: 'Thumbnail note',
  description: 'Description',
  tags: 'Tags',
}
const fieldLabel = (name: string) => {
  const [field = name, scene] = name.split(':')
  return scene ? `Scene ${scene} ${field}` : (FIELDS[field] ?? field)
}

watch(
  () => props.path,
  (path) => {
    draft.value = ''
    opened = chat.token()
    // The callbacks are captured here, so a late reply still reaches the item it belongs to
    void chat.open({ api: props.api, path, onChanged: props.onChanged, drawing: props.drawing })
  },
  { immediate: true },
)
onBeforeUnmount(() => chat.close(opened))

const canSend = () => Boolean(draft.value.trim()) && !chat.loading && !chat.busy && !chat.pending && !props.sendBlocked

const send = async () => {
  if (!canSend()) return
  const text = draft.value.trim()
  const sent = await chat.send(props.target ? { text, target: props.target } : { text })
  if (sent) draft.value = ''
}

const action = (message: IChatMessage) => {
  if (!message.proposal || !props.canApply) return null
  // A new thumbnail is drawn in a job, which only a host with `drawing` can follow
  if (!message.appliedAt) return message.target === 'thumbnail' && !props.drawing ? 'elsewhere' : 'apply'
  return message.revertedAt ? null : 'undo'
}
</script>

<template>
  <div>
    <div class="text-subtitle-1 font-weight-bold mb-2">Chat with the AI</div>
    <v-progress-linear v-if="chat.loading" indeterminate color="primary" class="mb-2" />

    <v-card
      v-for="message in chat.messages"
      :key="message.id"
      :variant="message.role === 'owner' ? 'tonal' : 'outlined'"
      :color="message.failed ? 'error' : undefined"
      class="pa-3 mb-2"
    >
      <div class="text-caption text-medium-emphasis">
        {{ message.role === 'owner' ? 'You' : 'AI' }}<span v-if="message.target !== 'pitch'">, {{ message.target }}</span>
      </div>
      <div class="chat-text">{{ message.text }}</div>

      <div v-for="(value, name) in message.proposal" :key="name" class="mt-2">
        <div class="text-caption font-weight-bold">{{ fieldLabel(String(name)) }}</div>
        <div class="chat-text text-medium-emphasis text-decoration-line-through">
          {{ message.before?.[name] || '(empty)' }}
        </div>
        <div class="chat-text">{{ value || '(empty)' }}</div>
      </div>

      <div v-if="message.proposal" class="d-flex align-center ga-2 mt-2">
        <span v-if="message.revertedAt" class="text-caption">Undone</span>
        <span v-else-if="message.appliedAt" class="text-caption text-success">Applied</span>
        <v-spacer />
        <span v-if="action(message) === 'elsewhere'" class="text-caption text-medium-emphasis">
          Apply it from the video chat on the Videos page.
        </span>
        <v-btn
          v-if="action(message) === 'apply'"
          size="small"
          color="primary"
          :disabled="chat.busy || chat.drawing || Boolean(applyBlocked)"
          @click="chat.apply(message.id)"
        >
          Apply
        </v-btn>
        <v-btn
          v-else-if="action(message) === 'undo'"
          size="small"
          variant="tonal"
          :disabled="chat.busy || chat.drawing || Boolean(applyBlocked)"
          @click="chat.undo(message.id)"
        >
          Undo
        </v-btn>
      </div>
    </v-card>

    <div v-if="chat.pending" class="text-body-2 text-medium-emphasis mb-2">
      <v-progress-circular indeterminate size="14" width="2" class="mr-2" />The AI is answering
    </div>
    <v-alert v-else-if="chat.messages[chat.messages.length - 1]?.role === 'owner'" type="warning" variant="tonal" class="mb-2">
      No answer arrived. Send your message again.
    </v-alert>
    <v-alert v-if="chat.drawing" type="info" variant="tonal" class="mb-2">
      The video is being changed. This can take a minute.
    </v-alert>
    <v-alert v-if="chat.error" type="error" variant="tonal" class="mb-2">{{ chat.error }}</v-alert>
    <div v-if="applyBlocked" class="text-caption text-warning mb-2">{{ applyBlocked }}</div>

    <div class="d-flex ga-2 align-start">
      <v-textarea
        v-model="draft"
        label="Ask a question or ask for a change"
        rows="2"
        auto-grow
        maxlength="4000"
        :disabled="Boolean(sendBlocked)"
        :hint="sendBlocked"
        persistent-hint
        class="flex-grow-1"
      />
      <v-btn color="secondary" :loading="chat.busy" :disabled="!canSend()" @click="send">Send</v-btn>
    </div>
  </div>
</template>

<style scoped>
.chat-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
