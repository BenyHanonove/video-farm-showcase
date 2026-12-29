<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Palette, Plus } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Badge } from '@ui/badge'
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
import { Progress } from '@ui/progress'
import ArtStyleDialog from '@art-styles/components/ArtStyleDialog.vue'
import { ArtStylesStore } from '@art-styles/composables/artStyles.store'
import type { IArtStyle } from '@art-styles/types/IArtStyle.types'
import { SnackbarStore } from '@shared/composables/snackbar.store'

const artStylesStore = ArtStylesStore()
const snackbar = SnackbarStore()

const dialogOpen = ref(false)
const editing = ref<IArtStyle | null>(null)
const deleting = ref<IArtStyle | null>(null)

const openDialog = (style: IArtStyle | null) => {
  editing.value = style
  dialogOpen.value = true
}

const handleDelete = async () => {
  const style = deleting.value
  if (!style) return
  deleting.value = null
  if (await artStylesStore.deleteStyle(style.id)) snackbar.success(`Art style "${style.name}" deleted`)
  else if (artStylesStore.error) snackbar.error(artStylesStore.error)
}

onMounted(artStylesStore.fetchStyles)
</script>

<template>
  <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
    <p class="text-sm text-muted-foreground">
      Reusable image styles. A channel's default replaces its bible art style.
    </p>
    <Button type="button" @click="openDialog(null)">
      <Plus class="size-4" />
      New Style
    </Button>
  </div>

  <Progress v-if="artStylesStore.loading" class="mb-4" />

  <Alert v-if="artStylesStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ artStylesStore.error }}</AlertDescription>
  </Alert>

  <EmptyState
    v-if="!artStylesStore.loading && artStylesStore.styles.length === 0"
    title="No art styles yet"
    subtitle="Channels use their bible art style until you pick one here."
    :icon="Palette"
  />

  <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2">
    <Card v-for="style in artStylesStore.styles" :key="style.id" class="flex h-full flex-col p-4">
      <div class="mb-2 flex items-center justify-between gap-2">
        <div class="text-base font-semibold">{{ style.name }}</div>
        <Badge variant="outline" class="font-mono text-[11px]">{{ style.aspectRatio }}</Badge>
      </div>
      <div class="mb-2 text-sm">{{ style.basePrompt }}</div>
      <div v-if="style.negativePrompt" class="mb-2 text-sm text-muted-foreground">
        Avoid: {{ style.negativePrompt }}
      </div>
      <div v-if="style.palette.length > 0" class="mb-2 flex flex-wrap gap-1">
        <Badge
          v-for="hex in style.palette"
          :key="hex"
          variant="outline"
          class="gap-1.5 font-mono text-[11px]"
        >
          <span class="size-2.5 rounded-full border border-border" :style="{ backgroundColor: hex }" />
          {{ hex }}
        </Badge>
      </div>
      <div class="mt-auto flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" size="sm" @click="openDialog(style)">Edit</Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          @click="deleting = style"
        >
          Delete
        </Button>
      </div>
    </Card>
  </div>

  <ArtStyleDialog v-model="dialogOpen" :art-style="editing" />

  <Dialog
    :open="deleting !== null"
    @update:open="(open) => { if (!open) deleting = null }"
  >
    <DialogContent class="sm:max-w-[440px]">
      <DialogHeader>
        <DialogTitle>Delete art style?</DialogTitle>
        <DialogDescription>
          "{{ deleting?.name }}" is removed for good. A style used by a channel cannot be deleted.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="ghost" @click="deleting = null">Cancel</Button>
        <Button type="button" variant="destructive" @click="handleDelete">Delete</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
