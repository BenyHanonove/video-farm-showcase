<script setup lang="ts">
import { Plus, Trash2 } from 'lucide-vue-next'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Label } from '@ui/label'
import { Switch } from '@ui/switch'
import { Textarea } from '@ui/textarea'
import type { ISceneRow } from '@production/composables/script.store'

const props = defineProps<{
  number: number
  editable: boolean
  disabled: boolean
  problem: string
  canInsert: boolean
  canRemove: boolean
}>()

defineEmits<{
  insert: []
  remove: []
}>()

const scene = defineModel<ISceneRow>({ required: true })

const onTogglePause = (value: boolean) => {
  if (props.editable) {
    scene.value.pause = value
  }
}
</script>

<template>
  <Card class="mb-3 p-4 shadow-none">
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <span class="text-sm font-bold">Scene {{ number }}</span>
      <Badge variant="secondary">{{ scene.visual }}</Badge>
      <span v-if="scene.estSeconds !== undefined" class="text-xs text-muted-foreground">
        about {{ scene.estSeconds }}s
      </span>
      <div class="flex-1" />
      <template v-if="editable">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          :disabled="disabled || !canInsert"
          @click="$emit('insert')"
        >
          <Plus class="size-4" />
          Insert after
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          class="text-destructive hover:bg-destructive/10 hover:text-destructive"
          :disabled="disabled || !canRemove"
          @click="$emit('remove')"
        >
          <Trash2 class="size-4" />
          Delete
        </Button>
      </template>
    </div>

    <div class="space-y-3">
      <FormField
        label="Narration"
        :html-for="`scene-${scene.key}-speech`"
        :error="problem || undefined"
      >
        <Textarea
          :id="`scene-${scene.key}-speech`"
          v-model="scene.speech"
          rows="2"
          :readonly="!editable"
          :disabled="disabled"
        />
      </FormField>

      <FormField label="Picture" :html-for="`scene-${scene.key}-picture`">
        <Textarea
          v-if="editable"
          :id="`scene-${scene.key}-picture`"
          v-model="scene.picture"
          rows="2"
          :disabled="disabled"
        />
        <Textarea
          v-else
          :id="`scene-${scene.key}-picture`"
          :model-value="scene.picture || scene.visualPrompt"
          rows="2"
          readonly
        />
      </FormField>

      <div class="flex flex-wrap items-center gap-2 pt-1">
        <Switch
          :id="`scene-${scene.key}-pause`"
          :model-value="scene.pause"
          :disabled="disabled || !editable"
          @update:model-value="onTogglePause"
        />
        <Label :for="`scene-${scene.key}-pause`">Pause after</Label>
      </div>
    </div>
  </Card>
</template>
