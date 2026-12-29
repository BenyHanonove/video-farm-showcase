<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { cn } from '@lib/utils'
import { Alert, AlertDescription } from '@ui/alert'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Progress } from '@ui/progress'
import { Textarea } from '@ui/textarea'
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

const canSend = () =>
  Boolean(draft.value.trim()) && !chat.loading && !chat.busy && !chat.pending && !props.sendBlocked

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
    <div class="mb-2 text-base font-bold">Chat with the AI</div>
    <Progress v-if="chat.loading" class="mb-2 h-1" />

    <Card
      v-for="message in chat.messages"
      :key="message.id"
      :class="
        cn(
          'mb-2 p-3 shadow-none',
          message.role === 'owner' ? 'bg-muted/60' : 'bg-card',
          message.failed && 'border-destructive/50 bg-destructive/10 text-destructive',
        )
      "
    >
      <div class="text-xs text-muted-foreground">
        {{ message.role === 'owner' ? 'You' : 'AI'
        }}<span v-if="message.target !== 'pitch'">, {{ message.target }}</span>
      </div>
      <div class="chat-text text-sm">{{ message.text }}</div>

      <div v-for="(value, name) in message.proposal" :key="name" class="mt-2">
        <div class="text-xs font-bold">{{ fieldLabel(String(name)) }}</div>
        <div class="chat-text text-sm text-muted-foreground line-through">
          {{ message.before?.[name] || '(empty)' }}
        </div>
        <div class="chat-text text-sm">{{ value || '(empty)' }}</div>
      </div>

      <div v-if="message.proposal" class="mt-2 flex items-center gap-2">
        <span v-if="message.revertedAt" class="text-xs text-muted-foreground">Undone</span>
        <span v-else-if="message.appliedAt" class="text-xs text-success">Applied</span>
        <div class="flex-1" />
        <span v-if="action(message) === 'elsewhere'" class="text-xs text-muted-foreground">
          Apply it from the video chat on the Videos page.
        </span>
        <Button
          v-if="action(message) === 'apply'"
          size="sm"
          :disabled="chat.busy || chat.drawing || Boolean(applyBlocked)"
          @click="chat.apply(message.id)"
        >
          Apply
        </Button>
        <Button
          v-else-if="action(message) === 'undo'"
          size="sm"
          variant="secondary"
          :disabled="chat.busy || chat.drawing || Boolean(applyBlocked)"
          @click="chat.undo(message.id)"
        >
          Undo
        </Button>
      </div>
    </Card>

    <div v-if="chat.pending" class="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 class="size-3.5 animate-spin" />
      <span>The AI is answering</span>
    </div>
    <Alert
      v-else-if="chat.messages[chat.messages.length - 1]?.role === 'owner'"
      variant="warning"
      class="mb-2"
    >
      <AlertDescription>No answer arrived. Send your message again.</AlertDescription>
    </Alert>
    <Alert v-if="chat.drawing" variant="info" class="mb-2">
      <AlertDescription>The video is being changed. This can take a minute.</AlertDescription>
    </Alert>
    <Alert v-if="chat.error" variant="destructive" class="mb-2">
      <AlertDescription>{{ chat.error }}</AlertDescription>
    </Alert>
    <div v-if="applyBlocked" class="mb-2 text-xs text-warning">{{ applyBlocked }}</div>

    <div class="flex items-start gap-2">
      <FormField
        label="Ask a question or ask for a change"
        html-for="chat-draft"
        :hint="sendBlocked"
        class="flex-1"
      >
        <Textarea
          id="chat-draft"
          v-model="draft"
          rows="2"
          maxlength="4000"
          :disabled="Boolean(sendBlocked)"
          class="min-h-[60px]"
        />
      </FormField>
      <Button variant="secondary" :disabled="!canSend()" class="mt-5" @click="send">
        <Loader2 v-if="chat.busy" class="size-4 animate-spin" />
        Send
      </Button>
    </div>
  </div>
</template>

<style scoped>
.chat-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
