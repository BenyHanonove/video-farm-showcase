<script setup lang="ts">
import { onMounted, ref } from 'vue'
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
  <div class="d-flex align-center justify-space-between ga-3 mb-4">
    <div class="text-body-2 text-medium-emphasis">
      Reusable image styles. A channel's default replaces its bible art style.
    </div>
    <v-btn color="primary" prepend-icon="mdi-plus" @click="openDialog(null)">New Style</v-btn>
  </div>

  <v-progress-linear v-if="artStylesStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="artStylesStore.error" type="error" variant="tonal" class="mb-4">
    {{ artStylesStore.error }}
  </v-alert>

  <EmptyState
    v-if="!artStylesStore.loading && artStylesStore.styles.length === 0"
    title="No art styles yet"
    subtitle="Channels use their bible art style until you pick one here."
    icon="mdi-palette-outline"
  />

  <v-row v-else dense>
    <v-col v-for="style in artStylesStore.styles" :key="style.id" cols="12" md="6">
      <v-card class="pa-4 h-100 d-flex flex-column">
        <div class="text-subtitle-1 font-weight-bold mb-2">{{ style.name }}</div>
        <div class="text-body-2 mb-2">{{ style.basePrompt }}</div>
        <div v-if="style.negativePrompt" class="text-body-2 text-medium-emphasis mb-2">
          Avoid: {{ style.negativePrompt }}
        </div>
        <v-spacer />
        <div class="d-flex justify-end ga-2">
          <v-btn variant="text" size="small" @click="openDialog(style)">Edit</v-btn>
          <v-btn variant="text" size="small" color="error" @click="deleting = style">Delete</v-btn>
        </div>
      </v-card>
    </v-col>
  </v-row>

  <ArtStyleDialog v-model="dialogOpen" :art-style="editing" />

  <v-dialog :model-value="deleting !== null" max-width="440" @update:model-value="deleting = null">
    <v-card class="pa-2">
      <v-card-title class="text-h6 font-weight-bold">Delete art style?</v-card-title>
      <v-card-text>"{{ deleting?.name }}" is removed for good. A style used by a channel cannot be deleted.</v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-spacer />
        <v-btn variant="text" @click="deleting = null">Cancel</v-btn>
        <v-btn color="error" @click="handleDelete">Delete</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
